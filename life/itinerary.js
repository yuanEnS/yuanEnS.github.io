// 结构化文本在本机解析，只有用户点击查找时才发送地名。
function parseTrip(raw) {
  const rows = [], names = {}, sequence = {};
  const add = (day,title,body='',time='',coords=[],duration='',cost='',date='') => {
    if (!title || !Number.isInteger(day) || day<0 || day>60) throw Error('请检查地点名和天数（最多 60 天）');
    const [lon,lat] = coords;
    const order = sequence[day] = (sequence[day] || 0)+1;
    rows.push({title:title.trim(),body:body.trim(),date,lat,lon,stop:{day,order,time,duration,cost}});
  };
  raw = raw.trim().replace(/\r/g,'');
  if (raw.startsWith('{')) {
    const obj = JSON.parse(raw);
    const groups = new Map((obj.groups || []).map(x=>[x.id,x.title.split('／').pop()]));
    for (const f of obj.features || [obj]) {
      if (f.geometry?.type !== 'Point') continue;
      const p = f.properties || {};
      const label = groups.get(p.group) || '';
      const day = Number(p.day ?? (/备选/.test(label)?0:label.match(/^D(\d+)/i)?.[1] || 1));
      const body = String(p.description || '').replace(/\*\*/g,'');
      add(day,String(p.name || p.title || '未命名地点').replace(/^\d+ · /,''),body.replace(/^\d\d:\d\d\s*｜\s*/,''),String(p.time || body.match(/^\d\d:\d\d/)?.[0] || ''),f.geometry.coordinates);
      if (label) names[day]=label.replace(/^D\d+\s*/,'');
    }
  } else if (raw.startsWith('<')) {
    const doc = new DOMParser().parseFromString(raw,'application/xml');
    const tags=(e,k)=>Array.from(e.getElementsByTagNameNS('*',k));
    for (const pm of tags(doc,'Placemark')) {
      const field=k=>tags(pm,k)[0]?.textContent.trim() || '';
      const group=pm.parentElement.firstElementChild?.textContent || '';
      const day=/^备选/.test(group)?0:Number(group.match(/^D(\d+)/i)?.[1] || 1);
      for (const pt of tags(pm,'Point')) {
        const c=tags(pt,'coordinates')[0].textContent.trim().split(',').map(Number);
        add(day,field('name') || '未命名地点',field('description').replace(/<[^>]*>/g,''),'',c);
      }
    }
  } else {
    let day=1, date='', last=null;
    for (let line of raw.split('\n')) {
      line=line.trim().replace(/\*\*/g,'').replace(/^[-•]\s+/,'');
      if (!line || line.startsWith('```')) continue;
      const head=line.replace(/^#+\s*/,'').match(/^(?:D(?:ay)?\s*(\d+)|第([一二三四五六七八九十]|\d+)天|备选|灰色图层)(?!\d)\s*(.*)/i);
      if (head && !/^D\d+\s+.+　/.test(line)) {
        day=head[1]?+head[1]:head[2]?Number(head[2]) || '〇一二三四五六七八九十'.indexOf(head[2]):0;
        date=head[3].match(/\d{4}-\d\d-\d\d/)?.[0] || '';
        names[day]=head[3].replace(date,'').replace(/^[｜|:：\s]+/,'').trim();
        last=null;continue;
      }
      if (/^#/.test(line)) {last=null;day=rows.length?null:1;continue;}
      if (day===null) continue;
      const opt=day===0 && line.match(/^D\d+\s+(.+?)　(.+)/);
      if (opt) {add(0,opt[1],opt[2]);last=null;continue;}
      const t=line.replace(/^\|\s*/,'').match(/^(上午|下午|晚上)?\s*(\d{1,2}|[一二三四五六七八九十])[:：点](\d\d|半)?[\s|｜]+(.+)/);
      if (!t) {if(last)last.body+=(last.body?'\n':'')+line;continue;}
      let h=Number.isNaN(+t[2])?'〇一二三四五六七八九十'.indexOf(t[2]):+t[2];
      if (['下午','晚上'].includes(t[1]) && h<12) h+=12;
      const time=String(h).padStart(2,'0')+':'+(t[3]==='半'?'30':t[3] || '00');
      const [title,duration,cost,note,location]=t[4].split(/\s*[|｜]\s*/);
      add(day,title,note,time,location?location.split(',').map(Number):[],duration,cost,date);
      last=rows[rows.length-1];
    }
  }
  if (!rows.length || rows.length>300) throw Error('请提供 1–300 个带时间的地点或地图点位');
  return {rows,names};
}
if (typeof module !== 'undefined') module.exports = parseTrip;

const tripColors = ['#d44136','#16845b','#7543b7','#146bc2','#c56a09','#047680','#983559'];
function setupTrip() {
  const panel=$('trip-panel');
  if (data.garden.kind!=='guide' || !canWrite() || panel.dataset.ready) return;
  panel.dataset.ready='1';
  panel.hidden=$('trip-fields').hidden=false;
  const plan=data.garden.itinerary || {days:[]};
  const city=$('trip-city'), size=$('trip-size'), msg=$('trip-msg'), box=$('trip-input');
  let center=plan.center, draft=[];
  city.value=plan.city || '';
  city.oninput=()=>{ center=null; };
  const maxDay=()=>Math.max(1,...data.items.map(x=>x.stop?.day || 0));
  function days(n,names={}) {
    n=Math.max(maxDay(),Math.min(60,Math.floor(n)||1));
    size.value=n;
    const controls=$('trip-days');
    while(controls.children.length>n) controls.lastChild.remove();
    for(let i=0;i<n;i++) {
      if(!controls.children[i]){
        const row=el('label','trip-row','D'+(i+1));
        const title=el('input','field'), color=el('input');
        title.placeholder='当天主题';title.maxLength=30;
        title.value=plan.days[i]?.name || '';
        color.type='color';color.value=plan.days[i]?.color || tripColors[i%tripColors.length];
        color.setAttribute('aria-label','第'+(i+1)+'天颜色');
        row.append(title,color);controls.append(row);
      }
      const input=controls.children[i].querySelector('input');
      if(!input.value && names[i+1]) input.value=names[i+1].slice(0,30);
    }
    const select=$('stop-day'), keep=select.value;
    select.replaceChildren();
    for(let j=1;j<=n;j++)select.add(new Option('第 '+j+' 天',j));
    select.add(new Option('备选',0));
    if(keep && +keep<=n)select.value=keep;
  }
  days(plan.days.length || 1);
  size.onchange=()=>days(+size.value);
  const settings=()=>({garden:data.garden.id,city:city.value.trim(),center,
    days:[...$('trip-days').children].map(r=>({name:r.children[0].value,color:r.children[1].value}))});
  async function savePlan(){
    await api('/garden/itinerary',settings());
  }
  $('trip-save').onclick=async()=>{
    try {await savePlan();await load();msg.textContent='行程设置已保存。';}
    catch(e){msg.textContent=errorText(e);}
  };
  async function search(q,where,choose){
    where.replaceChildren('查找中…');
    try{
      const {list}=await api('/garden/geo?guide=1&q='+encodeURIComponent(q));
      where.replaceChildren(list.length?'请选择正确的位置':'没有结果，请修改地名或点图定位。');
      for(const p of list){
        const b=el('button','place-choice',p.label);
        b.type='button';b.onclick=()=>{where.replaceChildren();choose(p);};where.append(b);
      }
    }catch(e){where.textContent=errorText(e);}
  }
  $('trip-locate').onclick=()=>search(city.value,$('trip-matches'),p=>{
    center=[p.lat,p.lon];map.focusAt?.(center);msg.textContent='已定位，点击保存行程设置。';
  });
  $('trip-copy').onclick=async()=>{
    const prompt='请生成'+(city.value || '目的地')+'的'+size.value+'天攻略，只输出 Markdown。每天用 ## D1 当天主题 作为标题，依次递增。每站严格一行，格式为 08:30 | 地点官方全名 | 60分钟 | 费用 | 交通和注意事项。备选景点放在 ## 备选 下，格式相同。不要编造经纬度，未知费用标注待核实。';
    try{await navigator.clipboard.writeText(prompt);msg.textContent='提示词已复制，生成行程后粘贴到下方。';}
    catch{window.prompt('复制提示词',prompt);}
  };
  $('trip-file').onchange=async e=>{
    const f=e.target.files[0];if(!f)return;
    if(f.size>3000000){msg.textContent='文件请控制在 3 MB 内。';return;}
    box.value=await f.text();preview();
  };
  const valid=x=>Number.isFinite(x.lat)&&Number.isFinite(x.lon)&&Math.abs(x.lat)<=85&&Math.abs(x.lon)<=180;
  $('trip-coords').onchange=()=>{if(box.value.trim())preview();};
  box.oninput=()=>{$('trip-preview').replaceChildren();$('trip-import').hidden=true;};
  async function preview(){
    $('trip-preview').replaceChildren();$('trip-import').hidden=true;
    try{
      const parsed=parseTrip(box.value);draft=parsed.rows;
      for (const row of draft) {
        const same=data.items.filter(x=>x.title===row.title && valid(x));
        if(!valid(row) && same.length===1)Object.assign(row,{lat:same[0].lat,lon:same[0].lon});
      }
      const file=$('trip-coords').files[0];
      if(file){
        if(file.size>3000000) throw Error('文件请控制在 3 MB 内');
        const points=parseTrip(await file.text()).rows;
        for(const row of draft){
          const hits=points.filter(p=>p.title===row.title && valid(p));
          if(hits.length===1 && !valid(row)) Object.assign(row,{lat:hits[0].lat,lon:hits[0].lon});
        }
      }
      days(Math.max(+size.value,...draft.map(x=>x.stop.day)),parsed.names);
      for(const row of draft){
        const section=el('div','trip-check'), line=el('div','trip-row');
        const check=el('input'),title=el('input','field'),lookup=el('button','','查找'),pin=el('button','','点图');
        check.type='checkbox';check.checked=true;row.check=check;
        check.setAttribute('aria-label','导入'+row.title);
        title.value=row.title;title.maxLength=100;
        const hint=el('small'), choices=el('div');
        const update=()=>{hint.textContent=valid(row)?'✓ '+row.lat.toFixed(5)+', '+row.lon.toFixed(5):'待确认位置';};
        const locate=p=>{row.lat=p.lat;row.lon=p.lon;update();map.setPick(p.lat,p.lon);};
        title.oninput=()=>{row.title=title.value.trim();row.lat=undefined;update();};
        lookup.onclick=()=>search([city.value,row.title].join(' ').trim(),choices,locate);
        pin.onclick=()=>{
          map.pickOnce?.(p=>{locate(p);section.scrollIntoView({block:'center'});});
          $('map').scrollIntoView({block:'center'});
          $('map-hint').textContent='请点选「'+row.title+'」的位置。';
        };
        update();
        line.append(check,title,lookup,pin);
        section.append(el('small','',[(row.stop.day?'D'+row.stop.day:'备选'),row.date,row.stop.time,row.stop.duration,row.stop.cost].filter(Boolean).join(' · ')),line,hint,choices);
        if(row.body)section.append(el('p','hint',row.body));
        $('trip-preview').append(section);
      }
      $('trip-import').hidden=false;
      msg.textContent='识别 '+draft.length+' 站，'+draft.filter(x=>!valid(x)).length+' 站需要定位。请核对后导入。';
    }catch(e){msg.textContent=e.message;}
  }
  $('trip-parse').onclick=preview;
  $('trip-import').onclick=async()=>{
    const selected=draft.filter(x=>x.check.checked);
    if(selected.some(x=>x.title.length>100 || x.body.length>5000 || (x.stop.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(x.stop.time)))){
      msg.textContent='请检查时间、地名（最多100字）与备注（最多5000字）。';return;
    }
    if(!selected.length || selected.some(x=>!valid(x)||!x.title||x.stop.day>+size.value)){
      msg.textContent='请补齐勾选地点的位置、名称和天数，或取消勾选。';return;
    }
    const key=x=>[x.title,x.stop?.day,x.stop?.time,x.date,Math.round(x.lat*1e5),Math.round(x.lon*1e5)].join('|');
    const seen=new Set(data.items.map(key));
    let added=0;
    $('trip-import').disabled=true;
    try{
      await savePlan();
      for(const {check,...x} of selected){
        if(seen.has(key(x)))continue;
        const earlier=data.items.filter(item=>item.stop?.day===x.stop.day);
        x.stop={...x.stop,order:x.stop.order+Math.max(0,...earlier.map(item=>item.stop.order))};
        msg.textContent='正在导入 '+x.title;
        await api('/garden/item',{garden:data.garden.id,...x});
        seen.add(key(x));added++;
      }
      await load();map.setPick(null);if(!editing)fillStop();
      msg.textContent='新增 '+added+' 站，跳过重复 '+(selected.length-added)+' 站。';
      $('trip-preview').replaceChildren();$('trip-import').hidden=true;
    }catch(e){msg.textContent='已添加 '+added+' 站。'+errorText(e);await load();}
    finally{$('trip-import').disabled=false;}
  };
}
function fillStop(item){
  if(data.garden.kind!=='guide')return;
  const stop=item?.stop || {};
  $('stop-day').value=String(stop.day ?? (Number($('stop-day').value)||1));
  for(const k of ['time','duration','cost'])$('stop-'+k).value=stop[k] || '';
  const next=()=>1+Math.max(0,...data.items.filter(x=>x.stop?.day===+$('stop-day').value).map(x=>x.stop.order));
  $('stop-order').value=stop.order || next();
  $('stop-day').onchange=()=>{$('stop-order').value=next();};
}
