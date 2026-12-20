(() => {
    'use strict';
    const $ = id => document.getElementById(id), T = window.Texture;
    const presets = {
        dither: { group: 'Surface', name: 'Cyber-dither', sub: 'Woven stipple', detail: 'Woven marks turn along the artwork’s fibres. Ordered marks use a regular threshold grid.', styles: [['woven','Woven'],['ordered','Ordered']], extra: 'Tonal contrast', scale: 'Grain scale', defaults: { intensity: 72, scale: 38, depth: 68, focus: 52, style:'woven' } },
        sacred: { group: 'Surface', name: 'Cyber-sacred', sub: 'Pearlescent relief', detail: 'Pearl changes colour with the local surface angle and film thickness. Contours trace bands of equal relief.', styles:[['film','Pearl film'],['contours','Contours']], extra: 'Iridescence', scale: 'Film thickness', defaults: { intensity: 79, scale: 47, depth: 62, focus: 65, style:'film' } },
        organic: { group: 'Grow', name: 'Physarum / organic', sub: 'Living transport network', detail: 'Young fronts branch out. As the colony ages, lightly used veins recede and established routes thicken.', extra: 'Growth reach', scale: 'Branch density', defaults: { intensity: 88, scale: 57, depth: 67, focus: 66, age:64, relief: 63, finish: 'nacre', variant: 0, origin: null } }
    };
    Object.assign(presets, Treatments.presets);
    const maps = [['depth', 'Depth'], ['light', 'Luminance'], ['subject', 'Prominence']];
    const state = {get mode(){return active()?.mode;}, map:null, image:null, a:null, name:'', depthName:'', depthImage:null,
        loading:false, exporting:false, compare:false, assets:new Map()};
    function makeLayer(mode, saved={}, peers=[]) {
        const base=presets[mode].name;
        let name=base,n=1;
        while(peers.some(l=>l.name===name))name=base+' '+(++n);
        let detId=saved.id;
        if(!detId){let k=1;while(peers.some(l=>l.id===mode+'#'+k))k++;detId=mode+'#'+k;}
        const anatomy=saved.anatomy;
        return {id:detId, name:saved.name || name, mode,visible:saved.visible!==false,
            settings:{...presets[mode].defaults,...saved.settings},strokes:saved.strokes || [],anatomy,
            region:Treatments.readRegion(saved.region), asset:typeof saved.asset==='string'?saved.asset:null,
            model:mode==='organic'?{routes:anatomy?.routes || [],edits:anatomy?.edits || [],active:anatomy?.active || null}:null};
    }
    // A fresh lab starts clean; ?texture=physarum (or any layer mode) starts with that layer.
    const startMode=new URLSearchParams(location.search).get('texture');
    let layers=startMode?[makeLayer(startMode==='physarum'?'organic':presets[startMode]?startMode:'dither')]:[];
    let selectedId=layers[0]?.id || null, boundId=null, removed=null;
    function active(){return layers.find(l=>l.id===selectedId);}
    let previewLong=1250;
    let sourcePreview, mapCanvases={}, animation=0, loadId=0, depthId=0, noticeTimeout, exportStatus='';
    const growthMaterial=createGrowthRenderer(), materialCache=new WeakMap();
    const guides=createGuidePainter(()=>active()?.analysis || state.a,schedule);
    let renderVersion = 0, picking = false, cursor = {x:.5,y:.5};
    function editingFibre(){return state.mode==='organic' && active().visible;}
    const fibres=createFibreEditor({
        analysis:()=>active()?.analysis, available:editingFibre, changed:schedule, report,
        begin:()=>{
            const redraw=!!state.map;
            guides.close();picking=false;$('origin-picker').hidden=true;state.map=null;state.compare=false;
            syncGrowthTools();syncView();if(redraw)schedule();
        }
    });
    const envFor=l=>({analysis:l.analysis || state.a, plate:state.image, assets:state.assets});
    const compositor=createStackRenderer(resolveMaterial, envFor);
    const compose=createComposeUI({state,active,layers:()=>layers,presets,schedule:()=>schedule(),report,status:t=>status(t),ready:()=>ready(),
        envFor:l=>envFor({...l,analysis:analysisFor(l)}), buildControls:()=>buildControls(), decodeBlob:b=>decodeBlob(b), updateMaps:()=>updateMaps(),
        addImageLayer:(asset,targetId)=>{
            state.assets.set(asset.id,asset);
            const target=layers.find(l=>l.id===targetId);
            if(target){target.asset=asset.id;buildControls();schedule();return;}
            saveEditor();
            const l=makeLayer('image',{asset:asset.id,name:asset.name.replace(/\.[^.]+$/,'')},layers);layers.push(l);selectLayer(l.id);panel.draw();
        }, isBusy:()=>picking || guides.active?.() });
    const panel=createLayerPanel({presets,layers:()=>layers,selectedId:()=>selectedId,
        add:mode=>{
            if(mode==='image'){compose.chooseAsset(null);return;}
            saveEditor();
            const l=makeLayer(mode,{},layers);layers.push(l);selectLayer(l.id);
        },
        select:selectLayer, move:(id,to)=>{
            const from=layers.findIndex(l=>l.id===id);
            if(from===to || from<0 || to<0 || to>=layers.length)return;
            layers.splice(to,0,layers.splice(from,1)[0]);panel.draw();showComposite();
        },
        toggle:id=>{soloState=null;const l=layers.find(l=>l.id===id);l.visible=!l.visible;panel.draw();syncView();showComposite();},
        solo:id=>soloLayer(id),
        intensity:(id,value)=>{layers.find(l=>l.id===id).settings.intensity=value;showComposite();},
        rename:(id,name)=>{const l=layers.find(l=>l.id===id);if(!l)return;l.name=name.slice(0,80);panel.draw();buildControls();queueCommit();},
        duplicate:id=>window.TorusLab?.duplicateLayer(id),
        blend:(id,value)=>{const l=layers.find(l=>l.id===id);if(!l)return;l.settings.blend=value;panel.draw();showComposite();},
        remove:id=>{
            saveEditor();
            const i=layers.findIndex(l=>l.id===id);
            removed={layer:layers[i],index:i,selected:selectedId};layers.splice(i,1);
            if(selectedId===id)selectedId=layers[Math.min(i,layers.length-1)]?.id || null;
            $('restore-layer').hidden=false;bindSelection();showComposite();
        },
        undoRemove:()=>{
            if(!removed)return;
            saveEditor();layers.splice(Math.min(removed.index,layers.length),0,removed.layer);
            selectedId=layers.some(l=>l.id===removed.selected)?removed.selected:removed.layer.id;
            removed=null;$('restore-layer').hidden=true;bindSelection();showComposite();
        }});
    function saveEditor(){
        const l=active();
        if(!l || l.id!==boundId || l.mode!=='organic')return;
        l.strokes=guides.strokes();l.anatomy=fibres.save();l.model=fibres.renderModel();l.undo=fibres.history();
    }
    function analysisFor(l) {
        if(l.mode!=='organic' || !state.a)return state.a;
        if(!l.analysis) {
            l.analysis={...state.a,guide:null};
            l.analysis.guide=guides.rasterize(l.strokes);
        } else if(l.analysis.depth!==state.a.depth) {
            l.analysis={...state.a,guide:l.analysis.guide};
        }
        return l.analysis;
    }
    function bindSelection(){
        const l=active();boundId=null;
        guides.close();fibres.close();
        if(l?.mode==='organic'){
            const a=analysisFor(l);
            if(a)guides.restore(l.strokes,a.guide);
            fibres.restore(l.anatomy,l.undo,l.model);
            boundId=l.id;
        } else fibres.restore();
        panel.draw();buildControls();syncView();
    }
    function selectLayer(id){
        if(selectedId===id)return;
        saveEditor();selectedId=id;bindSelection();showComposite();
    }
    function showComposite(){state.map=null;syncView();schedule();}

    // ---------- undo / redo (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z) ----------
    // A step is the layer stack as data: modes, names, order, visibility, settings, regions, guides and fibre edits.
    // Images (cut-outs, masks) are shared by reference; they never change in place.
    const history={stack:[],index:-1,timer:0,restoring:false,ids:new WeakMap(),serial:0};
    const plainObj=v=>v && typeof v==='object' && (Object.getPrototypeOf(v)===Object.prototype || Object.getPrototypeOf(v)===null);
    function cloneData(v){
        if(Array.isArray(v))return v.map(cloneData);
        if(plainObj(v)){const o={};for(const k of Object.keys(v))o[k]=cloneData(v[k]);return o;}
        return v;
    }
    function keyOf(snap){
        return JSON.stringify(snap,(k,v)=>{ if(v && typeof v==='object' && !Array.isArray(v) && !plainObj(v)){ if(!history.ids.has(v))history.ids.set(v,++history.serial); return '#'+history.ids.get(v);} return v; });
    }
    function captureState(){
        saveEditor();
        return {selectedId,layers:layers.map(l=>({id:l.id,name:l.name,mode:l.mode,visible:l.visible,asset:l.asset,settings:cloneData(l.settings),
            region:cloneData(l.region),strokes:cloneData(l.strokes),anatomy:cloneData(l.anatomy),model:cloneData(l.model),undo:l.undo}))};
    }
    function commitNow(){
        clearTimeout(history.timer);history.timer=0;
        if(history.restoring || !state.image)return;
        const snap=captureState(),key=keyOf(snap);
        if(history.stack[history.index]?.key===key)return;
        history.stack.length=history.index+1;
        history.stack.push({snap,key});
        if(history.stack.length>200)history.stack.shift();
        history.index=history.stack.length-1;
        window.dispatchEvent(new CustomEvent('torus:history'));
    }
    function queueCommit(){ if(history.restoring)return; clearTimeout(history.timer); history.timer=setTimeout(commitNow,350); }
    function resetHistory(){ history.stack=[];history.index=-1;clearTimeout(history.timer);history.timer=setTimeout(commitNow,0); }
    function stepHistory(d){
        if(history.timer)commitNow();
        const i=history.index+d;
        if(i<0 || i>=history.stack.length)return false;
        history.index=i;history.restoring=true;
        const {snap}=history.stack[i];
        try{
            layers=snap.layers.map(s=>({...s,settings:cloneData(s.settings),region:cloneData(s.region),strokes:cloneData(s.strokes),anatomy:cloneData(s.anatomy),model:cloneData(s.model),analysis:null}));
            selectedId=layers.some(l=>l.id===snap.selectedId)?snap.selectedId:layers[layers.length-1]?.id || null;
            removed=null;$('restore-layer').hidden=true;boundId=null;
            bindSelection();showComposite();
        } finally { history.restoring=false; }
        status(d<0?'Undone':'Redone');
        window.dispatchEvent(new CustomEvent('torus:history'));
        return true;
    }
    let soloState=null;
    function soloLayer(id){
        if(!layers.length)return;
        if(soloState && soloState.id===id){
            for(const l of layers) if(soloState.prev.has(l.id)) l.visible=soloState.prev.get(l.id);
            soloState=null;
            panel.draw();syncView();showComposite();status('Restored layer visibility');return;
        }
        const prev=new Map(layers.map(l=>[l.id,l.visible]));
        soloState={id,prev};
        for(const l of layers) l.visible=(l.id===id);
        panel.draw();syncView();showComposite();
        const target=layers.find(l=>l.id===id);
        status(target?'Solo: '+target.name+' (Alt-click eye to restore)':'Solo active');
    }
    function restoreState(snap,msg){
        if(!snap || !Array.isArray(snap.layers))return false;
        commitNow();
        soloState=null;
        history.restoring=true;
        try{
            layers=snap.layers.map(s=>({...s,settings:cloneData(s.settings),region:cloneData(s.region),strokes:cloneData(s.strokes),anatomy:cloneData(s.anatomy),model:cloneData(s.model),analysis:null}));
            selectedId=layers.some(l=>l.id===snap.selectedId)?snap.selectedId:layers[layers.length-1]?.id || null;
            removed=null;$('restore-layer').hidden=true;boundId=null;
            bindSelection();showComposite();
        } finally { history.restoring=false; }
        commitNow();
        if(msg)status(msg);
        return true;
    }
    async function renderStack(snap,w,h){
        if(!state.image || !state.a)return null;
        const src=T.canvas(w,h);
        T.context(src).drawImage(state.image,0,0,w,h);
        const list=(snap?.layers || []).filter(l=>l.visible && (l.settings?.intensity ?? 100)>0);
        if(!list.length)return src;
        const hydrated=list.map(raw=>{
            const l={id:raw.id,mode:raw.mode,name:raw.name,visible:raw.visible,settings:cloneData(raw.settings),
                strokes:cloneData(raw.strokes || []),anatomy:cloneData(raw.anatomy),model:cloneData(raw.model),
                region:Treatments.readRegion(cloneData(raw.region)),asset:raw.asset || null,analysis:null};
            const a=l.mode==='organic' ? {...state.a,guide:guides.rasterize(l.strokes)} : state.a;
            l.analysis=a;
            return {...l,analysis:{...a},owner:l};
        });
        try {
            const out=await compositor.render({source:src,w,h,layers:hydrated,preview:true});
            src.width=src.height=1;
            return out;
        } catch(e){
            src.width=src.height=1;
            throw e;
        }
    }
    window.addEventListener('torus:refresh',()=>{compositor.clear();schedule();});
    function snapshot() {
        saveEditor();
        return layers.map(l=>({id:l.id,mode:l.mode,name:l.name,visible:l.visible,settings:{...l.settings},
            analysis:{...analysisFor(l)},model:l.model,owner:l,region:{...l.region,strokes:l.region.strokes},asset:l.asset}));
    }
    async function resolveMaterial(layer,w,h,exporting) {
        const {analysis:a,settings:s,model,owner}=layer;
        const detail=Math.max(1,Math.min(6,Math.ceil(Math.max(w/a.w,h/a.h))));
        const key=JSON.stringify([s.scale,s.depth,s.focus,s.age,s.relief,s.finish,s.variant,s.origin,detail]);
        const cached=materialCache.get(owner);
        if(cached && cached.key===key && cached.model===model && cached.depth===a.depth && cached.guide===a.guide)return cached.result;
        const result=await growthMaterial(a,s,w,h,exporting,model);
        if(result && !exporting)materialCache.set(owner,{key,model,depth:a.depth,guide:a.guide,result});
        return result;
    }
    const waitFrame = () => new Promise(r => setTimeout(r, 0));
    function report(msg) { $('notice').textContent = msg; $('notice').hidden = false; clearTimeout(noticeTimeout); noticeTimeout = setTimeout(() => $('notice').hidden = true, 6500); }
    function status(text) { $('status').textContent = state.exporting ? exportStatus : text; }
    let colonyGrowth='';
    const ready = () => colonyGrowth && !state.map && !state.compare ? status(colonyGrowth) : status(state.map ? maps.find(([id]) => id === state.map)[1] + ' map' : state.compare ? (window.TorusVariations?.compareStatus?.() || 'Comparing original and texture') : 'Preview ready');
    let moreOpen=false;
    const choiceLabels={style:{engrave:'Ink',darkfield:'Stain',marble:'Colour',invent:'Colour',optics:'Glow family',print:'Palette',attention:'Periphery'},
        hatch:'Hatching',key:'Key',blend:'Blend',mirror:'Orientation'};
    function slider(key,label,value,min,max,onchange,format,defVal){
        const row = document.createElement('div');
        row.className = 'field';
        row.innerHTML = '<div class="field-line"><label></label><output></output></div><input type="range" step="1">';
        const input = row.querySelector('input'), output = row.querySelector('output'), lab = row.querySelector('label');
        input.id = 'param-' + key; input.min=min; input.max=max; input.value = value;
        lab.htmlFor = input.id; lab.textContent = label; output.setAttribute('for', input.id);
        const update = () => {
            const cur = Number(input.value);
            input.style.setProperty('--fill', (100*(cur-min)/(max-min)) + '%');
            output.textContent = format(cur);
            input.setAttribute('aria-valuetext',output.textContent);
            const changed = defVal !== undefined && Number.isFinite(Number(defVal)) && cur !== Number(defVal);
            row.classList.toggle('modified', changed);
        };
        const resetOne = () => {
            if (defVal === undefined || !Number.isFinite(Number(defVal))) return;
            const d = Number(defVal);
            if (Number(input.value) === d) return;
            input.value = String(d);
            onchange(d); update();
            status(label + ' reset to ' + format(d));
        };
        if (defVal !== undefined && Number.isFinite(Number(defVal))) {
            input.title = 'Double-click to reset to default';
            lab.title = 'Double-click to reset to default';
            input.ondblclick = resetOne;
            lab.ondblclick = resetOne;
        }
        update();
        input.oninput = () => { onchange(Number(input.value)); update(); };
        return row;
    }
    function buildControls() {
        const l=active();
        document.querySelector('.parameters').hidden=!l;
        document.querySelector('.about').hidden=!l;
        if(!l){guides.close();fibres.close();picking=false;$('origin-picker').hidden=true;compose.sync();return;}
        const p=presets[l.mode],values=l.settings;
        $('parameter-name').textContent=l.name;
        guides.close(); fibres.close(); fibres.sync();
        picking = false;
        $('origin-picker').hidden = true;
        $('organic-tools').hidden = state.mode !== 'organic';
        syncGrowthTools();
        $('description').textContent = p.detail;
        const pr=$('fx-preset'), prow=$('fx-preset-row');
        prow.hidden=!p.presets?.length;
        if(p.presets?.length){
            pr.replaceChildren();
            const custom=document.createElement('option');custom.value='';custom.textContent='Custom';pr.append(custom);
            for(const [n] of p.presets){const o=document.createElement('option');o.value=n;o.textContent=n;pr.append(o);}
            const match=p.presets.find(([,v])=>Object.entries(v).every(([k,x])=>values[k]===x));
            pr.value=match?match[0]:'';
            pr.onchange=()=>{const hit=p.presets.find(([n])=>n===pr.value);if(!hit)return;Object.assign(values,hit[1]);buildControls();schedule();};
        }
        $('fibre-sec').hidden=l.mode!=='organic';
        const styles = $('pattern-style');
        styles.hidden = !p.styles;
        const choices = styles.querySelector('div');
        choices.replaceChildren();
        for (const [index,[key,label]] of (p.styles || []).entries()) {
            const b = document.createElement('button'); b.type='button';b.textContent=label;
            b.setAttribute('aria-pressed',String(values.style===key));
            b.onclick=()=>{values.style=key; state.map=null; buildControls();syncView();schedule(); choices.children[index].focus();};
            choices.append(b);
        }
        $('controls').replaceChildren();
        const changed=()=>{ if (state.map) { state.map = null; syncView(); } schedule(); };
        const isFx=window.TorusGfx?.isFx(l.mode);
        for (const [key,options] of Object.entries(p.choices || {})) {
            if(isFx && key==='blend')continue;
            if(options.length>3 || isFx){
                const lab=choiceLabels[key],row=document.createElement('label');row.className='choice-select field';
                const cap=document.createElement('span');cap.textContent=key==='drive'?'Driven by':key==='lut'?'Film stock':typeof lab==='string'?lab:(lab?.[l.mode] || (window.TorusFX?.CHOICE_LABELS[key]) || 'Style');
                const sel=document.createElement('select');sel.dataset.choice=key;
                for(const [value,label] of options){const o=document.createElement('option');o.value=value;o.textContent=label;sel.append(o);}
                sel.value=values[key];sel.onchange=()=>{values[key]=sel.value;if(key==='lut')window.TorusGfx?.loadLut(sel.value);buildControls();changed();$('controls').querySelector('select[data-choice="'+key+'"]')?.focus();};
                row.append(cap,sel);$('controls').append(row);continue;
            }
            const set=document.createElement('fieldset');set.className='finish choice';
            const legend=document.createElement('legend');const lab=choiceLabels[key];
            legend.textContent=typeof lab==='string'?lab:(lab?.[l.mode] || 'Style');
            const row=document.createElement('div');
            for (const [value,label] of options) {
                const b=document.createElement('button');b.type='button';b.textContent=label;b.dataset.choice=key+':'+value;
                b.setAttribute('aria-pressed',String(values[key]===value));
                b.onclick=()=>{values[key]=value;buildControls();changed();$('controls').querySelector('[data-choice="'+key+':'+value+'"]')?.focus();};
                row.append(b);
            }
            set.append(legend,row);$('controls').append(set);
        }
        if (l.mode==='colony') {
            const tools=document.createElement('div');tools.className='growth-tools layer-tools';
            const b=document.createElement('button');b.type='button';b.textContent='Regrow colony';b.onclick=()=>{values.variant=(values.variant||0)+1;changed();};
            const t=document.createElement('button');t.type='button';t.id='place-focus';t.textContent=picking?'Cancel placement':values.origin?'Move target':'Place target';t.onclick=()=>startPicking();
            tools.append(b,t);
            if(values.origin){const c=document.createElement('button');c.type='button';c.textContent='Clear target';c.onclick=()=>{values.origin=null;buildControls();changed();};tools.append(c);}
            const f=document.createElement('button');f.type='button';f.textContent='Export growth frames';f.title='Renders 48 frames of the colony growing over the whole stack, up to 1920 px, as a ZIP of PNGs';f.onclick=()=>exportGrowth();
            tools.append(f);
            const note=document.createElement('p');note.className='layer-asset';note.id='colony-stats';note.textContent='Growing…';
            $('controls').append(tools,note);
        }
        if (l.mode==='image' || l.mode==='attention') {
            const tools=document.createElement('div');tools.className='growth-tools layer-tools';
            const add=(label,fn,id)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;if(id)b.id=id;tools.append(b);return b;};
            if (l.mode==='image') {
                const asset=state.assets.get(l.asset);
                add(asset?'Replace image':'Choose image',()=>compose.chooseAsset(l.id));
                add('Centre',()=>{values.x=50;values.y=50;buildControls();schedule();});
                add('Fill frame',()=>{const im=asset?.image;if(!im||!state.image)return;
                    const k=Math.max(1,(state.image.naturalWidth/state.image.naturalHeight)/(im.naturalWidth/im.naturalHeight));
                    values.size=Math.round(Math.min(300,100*k));values.x=50;values.y=50;values.rotate=0;buildControls();schedule();});
                const note=document.createElement('p');note.className='layer-asset';note.textContent=asset?asset.name+' · drag on the artwork to move, scroll to scale, Shift+scroll to rotate':'No image yet.';
                $('controls').append(tools,note);
            } else {
                add(picking?'Cancel placement':values.origin?'Move focus':'Place focus',()=>startPicking(),'place-focus');
                if(values.origin)add('Use auto',()=>{values.origin=null;buildControls();schedule();});
                $('controls').append(tools);
            }
        }
        const fields = p.fields ? p.fields.map(([k,lab,min=0,max=100])=>[k,lab,min,max]) :
            [['scale',values.style==='contours'?'Band spacing':p.scale,0,100],['depth','Depth response',0,100],['focus',p.extra,0,100]];
        if (state.mode === 'organic') fields.push(['age','Colony age',0,100],['relief','Wet relief',0,100]);
        for (const [key,label,min,max] of fields) {
            const fxFormat=window.TorusGfx?.formats[l.mode]?.[key];
            if(isFx && key==='driveAmount' && values.drive==='none')continue;
            const format=fxFormat ? fxFormat : v=>key==='age'?(v < 32 ? 'Exploring' : v < 69 ? 'Feeding' : 'Consolidating')+' · '+v+'%':key==='rotate'||key==='angle'?v+'°':v+'%';
            $('controls').append(slider(key,label,values[key],min,max,v=>{values[key]=v;changed();},format,p.defaults?.[key]));
        }
        // The first choice and the first three sliders stay in view; the rest fold into More settings.
        {
            const box=$('controls'),kids=[...box.children];let sliders=0,choices=0;const extra=[];
            for(const k of kids){
                const isSlider=k.classList.contains('field') && k.querySelector('input[type=range]') && !k.classList.contains('choice-select');
                const isChoice=k.classList.contains('choice-select') || k.matches('fieldset.choice');
                const drive=k.querySelector('select[data-choice="drive"]');
                if(isSlider){ if(++sliders>3)extra.push(k); }
                else if(isChoice){ if(drive || ++choices>1)extra.push(k); }
            }
            const dk=extra.find(k=>k.querySelector('select[data-choice="drive"]'));
            if(dk){const amt=box.querySelector('#param-driveAmount')?.closest('.field');if(amt && !extra.includes(amt))extra.push(amt);}
            if(extra.length>0){
                const det=document.createElement('details');det.className='more';det.open=moreOpen;
                const sum=document.createElement('summary');sum.textContent='More settings ('+extra.length+')';det.append(sum);
                det.ontoggle=()=>{moreOpen=det.open;};
                for(const k of extra)det.append(k);
                box.append(det);
            }
        }
        compose.sync();
    }
    function syncGrowthTools() {
        if(state.mode!=='organic')return;
        const s=active().settings;
        for (const b of document.querySelectorAll('[data-finish]')) b.setAttribute('aria-pressed',String(b.dataset.finish===s.finish));
        $('auto-origin').hidden = !s.origin;
        $('place-origin').textContent = picking ? 'Cancel placement' : s.origin ? 'Move origin' : 'Place origin';
        $('place-origin').setAttribute('aria-pressed',String(picking));
    }
    function placeAt(x,y) {
        active().settings.origin={x:Math.max(0,Math.min(1,x)),y:Math.max(0,Math.min(1,y))};
        picking=false; $('origin-picker').hidden=true; syncGrowthTools(); schedule();
        if(state.mode==='attention' || state.mode==='colony'){buildControls();$('place-focus')?.focus();} else $('place-origin').focus();
    }
    function updateCursor() {
        $('origin-picker').style.setProperty('--ox',cursor.x*100+'%');
        $('origin-picker').style.setProperty('--oy',cursor.y*100+'%');
    }
    function pointerPosition(event) {
        const box=$('origin-picker').getBoundingClientRect();
        return {x:(event.clientX-box.left)/box.width,y:(event.clientY-box.top)/box.height};
    }
    function makeMaps() {
        for (const [key, label] of maps) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'map';
            btn.dataset.map = key;
            btn.setAttribute('aria-pressed', 'false');
            btn.title = 'Inspect ' + label.toLowerCase() + ' map';
            btn.innerHTML = '<canvas width="112" height="76" aria-hidden="true"></canvas><span></span>';
            btn.lastChild.textContent = label;
            btn.onclick = () => { if (!state.a)
                return; state.map = state.map === key ? null : key; state.compare = false; syncView(); schedule(); };
            $('maps').append(btn);
        }
    }
    function updateMaps() {
        for (const btn of $('maps').children) {
            const c = btn.firstChild, source = T.mapImage(state.a, btn.dataset.map);
            mapCanvases[btn.dataset.map] = source;
            const scale = Math.max(c.width / source.width, c.height / source.height), w = source.width * scale, h = source.height * scale;
            c.getContext('2d').drawImage(source, (c.width - w) / 2, (c.height - h) / 2, w, h);
        }
        const ai=/Depth Anything/.test(state.depthName);
        $('depth-info').textContent = state.depthImage ? (ai ? 'AI depth (Depth Anything V2)' : 'Imported depth') + (state.a.invert ? ' · inverted' : ' · lighter is nearer') : 'Estimated depth · lighter is nearer';
        $('depth-info').title = state.depthName;
        $('invert-depth').hidden = !state.depthImage;
        $('clear-depth').hidden = !state.depthImage;
        $('invert-depth').setAttribute('aria-pressed', String(state.a.invert));
    }
    function resizePlate() {
        const stage = $('stage'), css = getComputedStyle(stage), freeW = stage.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight), freeH = stage.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
        if (!state.image)
            return;
        const s = Math.min(freeW / state.image.naturalWidth, freeH / state.image.naturalHeight);
        $('plate').style.width = Math.max(1, Math.floor(state.image.naturalWidth * s)) + 'px';
        $('plate').style.height = Math.max(1, Math.floor(state.image.naturalHeight * s)) + 'px';
    }
    function syncView() {
        $('organic-tools').hidden=!editingFibre();
        if (!editingFibre() || state.compare || state.map) {guides.close();fibres.close();}
        fibres.sync();
        $('export-passes').disabled=!state.a || state.loading || state.exporting;
        if (picking && (!(editingFibre() || ((state.mode==='attention' || state.mode==='colony') && active().visible)) || state.compare || state.map)) {
            picking=false;$('origin-picker').hidden=true;syncGrowthTools();
        }
        $('compare').disabled = !state.a || state.loading;
        $('compare').setAttribute('aria-pressed', String(state.compare));
        $('plate').classList.toggle('comparing', state.compare);
        $('back-texture').hidden = !state.map;
        for (const btn of $('maps').children) {
            const active = btn.dataset.map === state.map;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-pressed', String(active));
        }
        $('view-label').textContent = state.map ? maps.find(([key]) => key === state.map)[1] + ' map' : '';
        compose.sync();
    }
    async function render(version) {
        if (!sourcePreview || !state.a)
            return;
        const c = $('art'), ctx = T.context(c), w = c.width, h = c.height;
        if (state.map) {
            ctx.clearRect(0, 0, w, h);
            ctx.drawImage(mapCanvases[state.map], 0, 0, w, h);
            ready();
            return;
        }
        const entries=snapshot(), selected=entries.find(l=>l.id===selectedId);
        status('Rendering layers…');
        const current=()=>version===renderVersion;
        if(selected?.mode==='organic' && selected.visible) {
            const mat=await resolveMaterial(selected,w,h,false);
            if(!current() || !mat)return;
            fibres.rendered(mat);
        }
        const result=await compositor.render({source:sourcePreview,w,h,layers:entries,preview:true,current});
        if(!result)return;
        if(current()) {
            ctx.clearRect(0,0,w,h);ctx.drawImage(result,0,0);ready();compose.rendered();
            window.dispatchEvent(new CustomEvent('torus:rendered'));
        }
        result.width=result.height=1;
    }
    function schedule() {
        queueCommit();
        if(editingFibre() && !state.map) fibres.pending();
        if (animation)
            cancelAnimationFrame(animation);
        const version = ++renderVersion;
        animation = requestAnimationFrame(() => {
            animation = 0;
            render(version).catch(error => {
                if (version !== renderVersion) return;
                report('Preview could not render. Try a smaller image.');
                status('Preview unavailable'); console.error(error);
            });
        });
    }
    const decode = async (src) => { const img = new Image(); img.src = src; await img.decode(); if (!img.naturalWidth || !img.naturalHeight)
        throw Error('Empty image'); return img; };
    async function decodeBlob(blob) {
        const url=URL.createObjectURL(blob);
        try { return await decode(url); } finally { URL.revokeObjectURL(url); }
    }
    async function loadImage(src, name) {
        const id = ++loadId;
        renderVersion++;
        if(animation){cancelAnimationFrame(animation);animation=0;}
        depthId++;
        state.loading = true;
        status('Reading image…');
        $('export').disabled = true;
        $('save-study').disabled = true;
        $('send-motion').disabled = true;
        $('compare').disabled = true;
        try {
            if (src instanceof Blob && /\.zip$/i.test(name)) { const inner = await TorusStudy.fromZip(src); src = inner.blob; name = inner.name; }
            const bundle = src instanceof Blob && /\.torus$/i.test(name) ? await TorusStudy.unpack(src) : null;
            const source = bundle?.source || src, depthFile=bundle?.depth || null;
            const assets=new Map();
            for (const item of bundle?.assets || []) assets.set(item.id,{id:item.id,name:item.name,type:item.type,blob:item.blob,image:await decodeBlob(item.blob)});
            const [img, depthImage] = await Promise.all([source instanceof Blob ? decodeBlob(source) : decode(source), depthFile ? decodeBlob(depthFile) : null]);
            if (id !== loadId)
                return;
            const a = T.analyze(img), [w, h] = T.dimensions(img.naturalWidth, img.naturalHeight, previewLong);
            const recipe=bundle?.recipe;
            if (depthImage) T.setDepth(a, depthImage, recipe.invert===true);
            if (recipe) name=recipe.name;
            const preview = T.canvas(w, h), ctx = T.context(preview);
            ctx.drawImage(img, 0, 0, w, h);
            Object.assign(state, { image: img, a, name, source, map: null, compare: false, depthFile, depthName:recipe?.depthName || '', depthImage });
            if (bundle) state.assets=assets;
            boundId=null;removed=null;$('restore-layer').hidden=true;
            compositor.clear();sourcePreview=preview;
            if(recipe?.layers) {
                layers=recipe.layers.map(l=>makeLayer(l.mode,{...l,
                    settings:TorusStudy.readSettings({[l.mode]:l.settings},presets)[l.mode]}));
                selectedId=recipe.selectedLayerId;
            } else if(recipe) {
                const values=TorusStudy.readSettings(recipe.settings,presets);
                const old=makeLayer(recipe.mode,{settings:values[recipe.mode],strokes:recipe.strokes,anatomy:recipe.anatomy});
                layers=[old];selectedId=old.id;
                if(old.mode!=='organic' && (recipe.strokes.length || recipe.anatomy?.routes?.length || recipe.anatomy?.edits?.length || recipe.anatomy?.library?.length))
                    layers.unshift(makeLayer('organic',{settings:values.organic,strokes:recipe.strokes,anatomy:recipe.anatomy,visible:false}));
            } else {
                // Reuse the stack when placing a fresh artwork; anchors and guides belong to their original plate.
                layers=layers.map(l=>makeLayer(l.mode,{id:l.id,name:l.name,visible:l.visible,asset:l.asset,
                    region:{...l.region,strokes:[],source:l.region.source==='paint'?'all':l.region.source},
                    settings:l.mode==='organic' || l.mode==='attention'?{...l.settings,origin:null}:{...l.settings}}));
            }
            bindSelection();
            $('stage').style.setProperty('--art-ratio', String(img.naturalWidth / img.naturalHeight));
            for (const id of ['art', 'before']) {
                const c = $(id);
                c.width = w;
                c.height = h;
            }
            T.context($('before')).drawImage(preview, 0, 0);
            $('file-name').textContent = name;
            $('file-name').title = name;
            $('file-size').textContent = img.naturalWidth.toLocaleString() + ' × ' + img.naturalHeight.toLocaleString() + ' px';
            $('wipe').value = 50;
            setWipe();
            updateMaps();
            resizePlate();
            schedule();
            soloState=null;
            resetHistory();
            window.dispatchEvent(new CustomEvent('torus:loaded',{detail:{variations:recipe?.variations || null}}));
        }
        catch (e) {
            if (id === loadId) {
                report(/\.(torus|zip)$/i.test(name) ? 'Could not read this Torus study.' : 'Could not open this image. Try a PNG, JPEG or WebP file.');
                status(state.a ? 'Preview ready' : 'Import an image to start');
            }
        }
        finally {
            if (id === loadId) {
                state.loading = false;
                $('export').disabled = !state.a || state.exporting;
                $('save-study').disabled = !state.a;
                $('send-motion').disabled = !state.a;
                syncView();
            }
        }
    }
    async function importFile(file, depth = false) {
        if (!file)
            return;
        if (!depth) { await loadImage(file,file.name); return; }
        try {
            if (!state.a || state.loading) {
                report('Open the artwork before loading a depth map.');
                return;
            }
            const seq = ++depthId;
            const img = await decodeBlob(file);
            if (seq !== depthId)
                return;
            if (Math.abs((img.naturalWidth / img.naturalHeight) / (state.image.naturalWidth / state.image.naturalHeight) - 1) > .01) {
                report('Use a depth map with the same aspect ratio as the artwork.');
                return;
            }
            T.setDepth(state.a, img);
            state.depthImage = img;
            state.depthFile = file;
            state.depthName = file.name;
            updateMaps();
            schedule();
        }
        catch (e) {
            report('Could not read the depth map. Use a grayscale PNG or JPEG.');
        }
    }
    // Hosted as a claude.ai artifact the page cannot start downloads itself; the
    // platform's downloads capability saves files after the viewer confirms.
    const hosted=typeof window.claude?.use==='function';
    let saver=null;
    if(hosted){
        claude.use('downloads').then(d=>{saver=d;}).catch(()=>{});
        claude.use('desktop').then(async d=>{
            try{ if(d?.install && await d.install.state()==='available'){const b=$('install-app');b.hidden=false;b.onclick=()=>d.install.request().catch(()=>{});} }catch{}
        }).catch(()=>{});
        for(const id of ['estimate-depth','region-sam','send-motion','motion-link'])$(id).hidden=true;
        document.body.classList.add('hosted');
    }
    async function download(blob,name) {
        if(hosted){
            if(!saver){report('Saving files is not available in this view. Open the Lab in claude.ai in a browser or the desktop app.');return;}
            try{await saver.save({filename:name,data:blob});}
            catch(e){if(e?.code!=='declined')report('Could not save '+name+(e?.message?'. '+e.message:'.'));}
            return;
        }
        const url=URL.createObjectURL(blob),link=document.createElement('a');
        link.href=url;link.download=name;document.body.append(link);link.click();link.remove();
        setTimeout(()=>URL.revokeObjectURL(url),60000);
    }
    function studyRecipe() {
        saveEditor();
        const varList=window.TorusVariations?.exportData?.() || [];
        const varAssets=window.TorusVariations?.usedAssetIds?.() || [];
        const used=new Set([...layers.flatMap(l=>[l.asset,l.region.mask]),...varAssets].filter(Boolean));
        return {name:state.name,depthName:state.depthName,invert:state.a.invert,selectedLayerId:selectedId,
            layers:layers.map(l=>({id:l.id,mode:l.mode,name:l.name,visible:l.visible,settings:{...l.settings},
                ...(Treatments.hasRegion(l) || l.region.source!=='all'?{region:l.region}:{}),
                ...(l.asset?{asset:l.asset}:{}),
                ...(l.mode==='organic'?{strokes:l.strokes,anatomy:l.anatomy}: {})})),
            ...(varList.length?{variations:varList}:{}),
            assets:[...state.assets.values()].filter(x=>used.has(x.id))};
    }
    $('save-study').onclick=async()=>{
        if (!state.source || state.loading) return;
        const {source,depthFile,name}=state;
        const recipe=studyRecipe();
        try {
            const original=source instanceof Blob ? source : /^data:/.test(source) ? (()=>{
                // Decode a data URL by hand: hosted pages may not fetch data: URLs.
                const [head,body]=source.split(','),type=(head.match(/^data:([^;,]+)/)||[])[1]||'image/png';
                const bytes=/;base64/.test(head)?Uint8Array.from(atob(body),c=>c.charCodeAt(0)):new TextEncoder().encode(decodeURIComponent(body));
                return new Blob([bytes],{type});
            })() : await (await fetch(source)).blob();
            const study=TorusStudy.pack(recipe,original,depthFile,recipe.assets),base=name.replace(/\.[^.]+$/,'');
            if(hosted) download(await TorusPasses.zip([[base+'.torus',study]]),base+'-study.zip');
            else download(study,base+'.torus');
        } catch { report('Could not save the study. Your artwork is still open.'); }
    };
    // Morphogenesis reads the look from the same local address (see handoff.js).
    $('send-motion').onclick=async()=>{
        if(!state.a || state.loading || !window.TorusHandoff?.available)return;
        try {
            const {assets,...recipe}=studyRecipe();
            await TorusHandoff.put('look',{recipe,assets:assets.map(a=>({id:a.id,name:a.name,type:a.type,blob:a.blob}))});
            report(location.protocol==='file:'?'Look saved. Open Morphogenesis from the same launcher to use it.':'Look sent. In Morphogenesis it loads by itself, or choose Use Lab look.');
        } catch(e){ report('Could not send the look. Save the study instead and load it in Morphogenesis.'); console.error(e); }
    };
    const encodePng=c=>new Promise((ok,fail)=>c.toBlob(b=>b?ok(b):fail(Error('PNG encoding failed')),'image/png'));
    async function exportArtwork(passes=false, bit16=false) {
        if(!state.image || state.exporting || state.loading || (passes && !editingFibre()))return;
        const {image,name}=state, entries=snapshot(), chosen=entries.find(l=>l.id===selectedId);
        const recipe=passes?studyRecipe():null,w=image.naturalWidth,h=image.naturalHeight;
        const progress=msg=>{exportStatus=msg;status('');};
        let finalCanvas,underlay,underlayCanvas;
        state.exporting=true;$('export').disabled=true;$('export-passes').disabled=true;
        $('export').querySelector('span').textContent=bit16?'Exporting 16-bit…':'Exporting…';
        progress('Rendering full-resolution layers…');
        const prevGpu=window.TorusTreatmentsGL?.enabled;
        if(window.TorusTreatmentsGL)window.TorusTreatmentsGL.enabled=false; // exact bit-identical CPU master export
        try {
            await waitFrame();
            const lower=passes?entries.slice(0,entries.indexOf(chosen)):[];
            const hasUnderlay=lower.some(l=>l.visible && l.settings.intensity);
            if(passes && !hasUnderlay)underlay=image;
            finalCanvas=await compositor.render({source:image,w,h,layers:entries,
                progress:(i,n,f)=>progress('Rendering layers · '+Math.round(100*(i+f)/n)+'%'),
                captureBefore:passes && hasUnderlay?(l,plate)=>{
                    if(l.id!==chosen.id)return;
                    underlayCanvas=T.canvas(w,h);T.context(underlayCanvas).drawImage(plate,0,0);underlay=underlayCanvas;
                }:null});
            progress(bit16?'Encoding 16-bit PNG (sRGB)…':'Encoding PNG…');
            const base=name.replace(/\.[^.]+$/,'');
            if(!passes){
                const suffix=entries.length===1?({dither:'cyber-dither',sacred:'cyber-sacred',organic:'physarum-organic'})[entries[0].mode] || entries[0].mode:'layer-stack';
                const blob=bit16 && window.TorusPNG16 ? await window.TorusPNG16.encode(finalCanvas) : await encodePng(finalCanvas);
                download(blob,base+'-'+suffix+(bit16?'-16bit':'')+'.png');
            } else {
                if(!underlay){underlayCanvas=await compositor.render({source:image,w,h,layers:lower});underlay=underlayCanvas;}
                const mat=await resolveMaterial(chosen,w,h,true);
                const stack=entries.length>1?{original:image,selectedId:chosen.id,composite:await encodePng(finalCanvas)}:null;
                const zip=await TorusPasses.export({source:underlay,mat,intensity:chosen.settings.intensity,recipe,name,progress,stack});
                download(zip,base+'-torus-passes.zip');
            }
        } catch(error){report((passes?'Pass export':'PNG export')+' could not finish. '+error.message);console.error(error);}
        finally {
            if(window.TorusTreatmentsGL && prevGpu!==undefined)window.TorusTreatmentsGL.enabled=prevGpu;
            if(finalCanvas)finalCanvas.width=finalCanvas.height=1;
            if(underlayCanvas)underlayCanvas.width=underlayCanvas.height=1;
            state.exporting=false;$('export').disabled=state.loading || !state.a;
            $('export').querySelector('span').textContent='Export';syncView();ready();
        }
    }
    $('export-passes').onclick=()=>exportArtwork(true);
    // A film of the colony growing: the whole stack rendered at evenly spaced steps.
    async function exportGrowth(frames=48) {
        const l=active();
        if(!l || l.mode!=='colony' || !state.image || state.exporting || state.loading)return;
        const total=Colony.targetSteps(l.settings), [w,h]=T.dimensions(state.image.naturalWidth,state.image.naturalHeight,1920), files=[];
        state.exporting=true;$('export').disabled=true;
        try {
            for(let f=1;f<=frames;f++){
                exportStatus='Rendering growth frame '+f+' of '+frames;status('');
                const entries=snapshot().map(e=>e.id===l.id?{...e,settings:{...e.settings,steps:Math.round(total*f/frames)}}:e);
                const c=await compositor.render({source:state.image,w,h,layers:entries});
                files.push([state.name.replace(/\.[^.]+$/,'')+'-colony-'+String(f).padStart(3,'0')+'.png',await encodePng(c)]);
                c.width=c.height=1;
            }
            exportStatus='Packing frames';status('');
            download(await TorusPasses.zip(files),state.name.replace(/\.[^.]+$/,'')+'-colony-growth.zip');
        } catch(error){report('Growth export could not finish. '+error.message);console.error(error);}
        finally{state.exporting=false;$('export').disabled=state.loading || !state.a;schedule();ready();}
    }
    function setWipe() { $('plate').style.setProperty('--split', $('wipe').value + '%'); }
    function toggleExpand() {
        const on = $('viewport').classList.toggle('expanded');
        document.body.classList.toggle('expanded', on);
        $('maximize').setAttribute('aria-pressed', String(on));
        $('maximize').title = on ? 'Restore viewport' : 'Expand viewport';
        $('maximize').setAttribute('aria-label', $('maximize').title);
        resizePlate();
    }
    for (const [key, isDepth] of [['image-input', false], ['depth-input', true]]) {
        $(key).onchange = e => { const f = e.target.files[0]; e.target.value = ''; importFile(f, isDepth); };
    }
    for (const b of document.querySelectorAll('[data-finish]')) b.onclick=()=>{
        active().settings.finish=b.dataset.finish; state.map=null;syncGrowthTools();syncView();schedule();
    };
    function startPicking(){
        if(!state.image)return;
        guides.close();fibres.close();
        picking=!picking; state.compare=false;state.map=null;
        $('origin-picker').hidden=!picking;
        cursor={...(active().settings.origin || {x:.5,y:.5})};
        updateCursor();syncGrowthTools();syncView();schedule();
        if(picking){$('origin-picker').focus();$('origin-picker').scrollIntoView({block:'nearest'});}
        if(state.mode==='attention' || state.mode==='colony'){const b=$('place-focus');const o=active().settings.origin,w=state.mode==='colony'?'target':'focus';if(b)b.textContent=picking?'Cancel placement':o?'Move '+w:'Place '+w;}
    }
    $('place-origin').onclick=startPicking;
    $('origin-picker').onpointermove=e=>{cursor=pointerPosition(e);updateCursor();};
    $('origin-picker').onclick=e=>{
        const pos=e.detail ? pointerPosition(e) : cursor;placeAt(pos.x,pos.y);
    };
    $('origin-picker').onkeydown=e=>{
        if(e.key==='Escape'){e.preventDefault();startPicking();return;}
        if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
        e.preventDefault();const step=e.shiftKey ? .05 : .01;
        cursor.x=Math.max(0,Math.min(1,cursor.x+(e.key==='ArrowRight'?step:e.key==='ArrowLeft'?-step:0)));
        cursor.y=Math.max(0,Math.min(1,cursor.y+(e.key==='ArrowDown'?step:e.key==='ArrowUp'?-step:0)));
        updateCursor();
    };
    $('auto-origin').onclick=()=>{active().settings.origin=null;picking=false;$('origin-picker').hidden=true;state.map=null;syncGrowthTools();syncView();schedule();};
    $('regrow').onclick=()=>{active().settings.variant++;state.map=null;syncView();schedule();};
    for (const b of document.querySelectorAll('[data-brush]')) b.onclick=()=>{
        if (!state.a || state.loading) return;
        fibres.close();picking=false; $('origin-picker').hidden=true; state.map=null;state.compare=false;
        syncView();syncGrowthTools();guides.activate(b.dataset.brush);schedule();
    };
    $('import').onclick = () => $('image-input').click();
    $('import-depth').onclick = () => $('depth-input').click();
    $('export').onclick = ()=>exportArtwork();
    $('invert-depth').onclick = () => { if (!state.depthImage)
        return; T.setDepth(state.a, state.depthImage, !state.a.invert); updateMaps(); schedule(); };
    $('clear-depth').onclick = () => { depthId++; T.setDepth(state.a, null); state.depthImage = null; state.depthFile=null; state.depthName = ''; updateMaps(); schedule(); };
    $('compare').onclick = () => { state.map = null; state.compare = !state.compare; syncView(); schedule(); };
    $('wipe').oninput = setWipe;
    $('back-texture').onclick = () => { state.map = null; syncView(); schedule(); };
    $('maximize').onclick = toggleExpand;
    $('reset').onclick = () => { if (state.mode==='organic') {guides.reset();fibres.restore();} active().settings = { ...presets[state.mode].defaults }; panel.draw(); state.map = null; buildControls(); syncView(); schedule(); };
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('viewport').classList.contains('expanded'))
        toggleExpand(); });
    const stage = $('stage');
    let dragDepth = 0;
    const hasFile = e => e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
    window.addEventListener('dragover', e => { if (hasFile(e))
        e.preventDefault(); });
    window.addEventListener('drop', e => { if (hasFile(e))
        e.preventDefault(); });
    stage.ondragenter = e => { if (hasFile(e)) {
        e.preventDefault();
        dragDepth++;
        stage.classList.add('dragging');
    } };
    stage.ondragleave = e => { if (--dragDepth <= 0) {
        dragDepth = 0;
        stage.classList.remove('dragging');
    } };
    stage.ondrop = e => { e.preventDefault(); dragDepth = 0; stage.classList.remove('dragging'); importFile(e.dataTransfer.files[0]); };
    // A colony grows in the background; redraw as it grows and report its census.
    let colonyTimer=0;
    window.addEventListener('torus-colony',e=>{
        const {step,target,cells,species}=e.detail, done=step>=target;
        colonyGrowth=done?'':'Growing colony: step '+step+' of '+target;
        const note=$('colony-stats');
        if(note)note.textContent=(done?'Grown to step '+step:'Step '+step+' of '+target)+': '+cells+' living cells, '+species+' species.';
        if(!colonyTimer||done){clearTimeout(colonyTimer);colonyTimer=setTimeout(()=>{colonyTimer=0;schedule();},done?0:220);}
        if(!state.exporting) status(colonyGrowth || 'Preview ready');
    });
    // Preview resolution: the long side of the plate the preview renders at. Export is always full size.
    function setPreviewLong(n){
        previewLong=Math.max(256,Math.round(n));
        if(!state.image)return;
        const img=state.image,[w,h]=T.dimensions(img.naturalWidth,img.naturalHeight,previewLong);
        if(sourcePreview && sourcePreview.width===w && sourcePreview.height===h)return;
        const preview=T.canvas(w,h);T.context(preview).drawImage(img,0,0,w,h);
        sourcePreview=preview;compositor.clear();
        for(const id of ['art','before']){const c=$(id);c.width=w;c.height=h;}
        T.context($('before')).drawImage(preview,0,0);
        schedule();
    }
    function addLayerOf(mode,saved={}){
        saveEditor();
        const l=makeLayer(mode,saved,layers);layers.push(l);selectedId=l.id;bindSelection();showComposite();return l;
    }
    // The public face of the lab, for the menus, tools and shortcuts in shell.js.
    window.TorusLab={state,presets,layers:()=>layers,active,select:id=>selectLayer(id),addLayer:addLayerOf,
        removeLayer:id=>panelRemove(id),
        duplicateLayer:id=>{const l=layers.find(x=>x.id===id);if(!l)return;saveEditor();const c=makeLayer(l.mode,{...cloneData({settings:l.settings,region:l.region,strokes:l.strokes,anatomy:l.anatomy}),name:l.name+' copy',asset:l.asset,visible:l.visible},layers);layers.splice(layers.indexOf(l)+1,0,c);selectedId=c.id;bindSelection();showComposite();},
        soloLayer,get soloId(){return soloState?.id || null;},
        captureState,restoreState,stateKey:snap=>keyOf(snap || captureState()),renderStack,downloadBlob:download,
        undo:()=>stepHistory(-1),redo:()=>stepHistory(1),canUndo:()=>history.index>0,canRedo:()=>history.index<history.stack.length-1,
        exportPng:()=>exportArtwork(),exportPng16:()=>exportArtwork(false,true),exportPasses:()=>exportArtwork(true),open:()=>$('image-input').click(),saveStudy:()=>$('save-study').click(),
        placeImage:()=>compose.chooseAsset(null),compose,schedule,refresh:()=>{compositor.clear();schedule();},buildControls:()=>buildControls(),
        drawPanel:()=>panel.draw(),status:t=>status(t),report,ready:()=>ready(),resizePlate:()=>resizePlate(),
        setPreviewLong,get previewLong(){return previewLong;},source:()=>sourcePreview,commit:()=>commitNow(),
        startOrigin:()=>startPicking(),guides,fibres,toggleCompare:()=>$('compare').click()};
    function panelRemove(id){const i=layers.findIndex(l=>l.id===id);if(i<0)return;saveEditor();removed={layer:layers[i],index:i,selected:selectedId};layers.splice(i,1);if(selectedId===id)selectedId=layers[Math.min(i,layers.length-1)]?.id || null;$('restore-layer').hidden=false;bindSelection();showComposite();}
    panel.draw();
    makeMaps();
    buildControls();
    new ResizeObserver(resizePlate).observe(stage);
    const handoff=new URLSearchParams(location.search).get('handoff')==='frame' && window.TorusHandoff?.available;
    if (handoff)
        TorusHandoff.get('frame').then(r=>r?.value?.blob ? loadImage(r.value.blob,r.value.name) : window.SPECIMEN_URL && loadImage(window.SPECIMEN_URL,'Lamella study.jpg'))
            .catch(()=>window.SPECIMEN_URL && loadImage(window.SPECIMEN_URL,'Lamella study.jpg'));
    else if (window.SPECIMEN_URL)
        loadImage(window.SPECIMEN_URL, 'Lamella study.jpg');
    else
        status('Import an image to start');
})();
