// 行程标题格式：D1 · 01 · 08:30 · 地名；备选点不连线。
function stopGroup(item) {
  const match = /^(D\d+|备选) · (\d+) · /.exec(item.title);
  return match ? match[1] : '其他';
}

function cityMap(root, {onPin, onPick}) {
  root.className = 'city-map';
  const wrap = root.parentElement;
  wrap.classList.add('city-wrap');
  wrap.querySelector('.heat-key').hidden = true;
  const tabs = document.createElement('div');
  tabs.className = 'city-tabs';
  root.before(tabs);
  const map = L.map(root, {scrollWheelZoom:false, zoomSnap:0.25});
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom:19, attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  const layer = L.layerGroup().addTo(map);
  const colors = ['#64748b','#d44136','#16845b','#7543b7','#146bc2','#c56a09'];
  let active = '全部', groups, pick, writable;
  const point = item => [item.lat, item.lon];
  function render() {
    layer.clearLayers();
    tabs.replaceChildren();
    const bounds = [];
    for (const name of ['全部', ...groups.keys()]) {
      const button = document.createElement('button');
      button.type = 'button';
      const day = /^D/.test(name) ? Number(name.slice(1)) : 0;
      const color = colors[day % colors.length];
      button.style.setProperty('--route', name === '全部' ? '#303841' : color);
      button.textContent = name;
      button.setAttribute('aria-pressed', String(active === name));
      button.onclick = () => { active = name; render(); };
      tabs.append(button);
      if (name === '全部') continue;
      const stops = groups.get(name);
      const visible = active === '全部' || active === name;
      for (const item of stops) {
        const card = document.getElementById('item-' + item.id);
        if (card) card.hidden = !visible;
      }
      if (!visible) continue;
      const path = stops.map(point);
      bounds.push(...path);
      if (day && path.length > 1) {
        L.polyline(path, {color:'white', weight:7, interactive:false}).addTo(layer);
        L.polyline(path, {color, weight:4, interactive:false}).addTo(layer);
      }
      stops.forEach((item,i) => {
        const icon = L.divIcon({className:'city-pin', iconSize:[30,38], iconAnchor:[15,38],
          html:'<span style="background:'+color+'"><b>'+(i+1)+'</b></span>'});
        const label = document.createElement('strong');
        label.textContent = item.title;
        const text = document.createElement('p');
        text.textContent = item.body || '';
        const popup = document.createElement('div');
        const read = document.createElement('button');
        read.textContent = '查看这一站';
        read.type = 'button';
        read.onclick = () => onPin(item);
        popup.append(label, text, read);
        L.marker(point(item), {icon, title:item.title, alt:item.title, riseOnHover:true})
          .bindPopup(popup, {maxWidth:245, maxHeight:200, offset:[0,-30]}).addTo(layer);
      });
    }
    requestAnimationFrame(() => {
      map.invalidateSize();
      if (bounds.length) map.fitBounds(bounds, {paddingTopLeft:[32,54], paddingBottomRight:[32,32], maxZoom:16});
      else map.setView([20,0],2);
      document.querySelectorAll('#items .trip').forEach(card => {
        card.hidden = active !== '全部' && !groups.get(active).some(x => card.id === 'item-'+x.id);
      });
    });
  }
  function setPick(lat,lon) {
    if (pick) pick.remove();
    if (lat == null) return;
    pick = L.circleMarker([lat,lon], {color:'#be3327', radius:10, interactive:false}).addTo(map);
    if (!map.getBounds().contains([lat,lon])) map.panTo([lat,lon]);
  }
  map.on('click', e => {
    if (!writable) return;
    const {lat,lng} = e.latlng.wrap();
    setPick(lat,lng);
    onPick(lat,lng);
  });
  return {setPick, picking(on) { writable = on; }, city:true, setPins(items) {
    groups = new Map();
    for (const item of items) {
      const key = stopGroup(item);
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(item);
    }
    if (!groups.has(active)) active = '全部';
    render();
  }};
}
