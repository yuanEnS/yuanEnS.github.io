// 生活园写文章、写园地条目时上传图片。要先加载 life.js（用它的 API、getToken）。
// 会员才能传：初级会员一篇最多 1 张，高级会员最多 9 张。图片（含苹果的 HEIC）在手机上先压缩成 JPEG（长边 1600 像素），
// 再传到服务器，正文里插入一行 ![](图片地址)。
const IMAGE_SIDE = 1600;
const IMAGE_BYTES = 1200 * 1024;
const IMAGE_LEVELS = ['', '初级会员', '高级会员'];
// 苹果手机的 HEIC 照片：Safari 自己能打开；电脑上的 Chrome、Edge、Firefox 打不开，
// 这时才临时加载解码工具（约 1.3 MB）把它转成 JPEG
const HEIC2ANY = 'https://cdnjs.cloudflare.com/ajax/libs/heic2any/0.0.4/heic2any.min.js';

// 正文里已经有几张本站上传的图片（和服务器的算法一样，同一张只算一次）
function countImages(text) {
  const keys = new Set();
  for (const m of text.matchAll(/\/img\/(u\d+\/[0-9a-f]{24}\.(?:jpg|png|webp))\b/g)) keys.add(m[1]);
  return keys.size;
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('打不开这张图片，换一张试试'));
    };
    img.src = url;
  });
}

// 看文件头：HEIC/HEIF 第 4 到 12 个字节是 ftypheic、ftypmif1 这样的（有的浏览器给的文件类型是空的）
async function isHeic(file) {
  if (/image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name || '')) return true;
  const head = new Uint8Array(await file.slice(4, 12).arrayBuffer());
  const brand = String.fromCharCode(...head);
  return /^ftyp(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand);
}

let heicReady = null;
function loadHeic2any() {
  if (window.heic2any) return Promise.resolve();
  if (!heicReady) {
    heicReady = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = HEIC2ANY;
      script.onload = resolve;
      script.onerror = () => {
        heicReady = null;
        reject(new Error('苹果照片（HEIC）的转换工具没加载出来，请稍后再试，或者先在手机上把照片存成 JPEG'));
      };
      document.head.append(script);
    });
  }
  return heicReady;
}

async function openImage(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (e) {}
  try {
    return await loadImage(file);
  } catch (err) {
    if (!await isHeic(file)) throw err;
  }
  await loadHeic2any();
  let jpeg;
  try {
    jpeg = await window.heic2any({ blob: file, toType: 'image/jpeg', quality: 0.92 });
  } catch (e) {
    throw new Error('这张苹果照片（HEIC）转换不了，换一张试试');
  }
  return loadImage(Array.isArray(jpeg) ? jpeg[0] : jpeg);
}

async function shrinkImage(file) {
  const source = await openImage(file);
  const w = source.width, h = source.height;
  const scale = Math.min(1, IMAGE_SIDE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // 透明的 PNG 变成白底
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  let blob = null;
  for (const quality of [0.82, 0.7, 0.55]) {
    blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob) throw new Error('这张图片处理不了，换一张试试');
    if (blob.size <= IMAGE_BYTES) break;
  }
  return blob;
}

async function sendImage(blob) {
  const res = await fetch(`${API}/life/image`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'image/jpeg' },
    body: blob,
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || '上传失败'), { status: res.status });
  return data.url;
}

// textarea：正文框；button：「图片」按钮；hint：说明文字；say：显示提示的函数；unit：每篇 / 每条
function setupImages({ textarea, button, hint, say, onInsert, unit = '篇' }) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*,.heic,.heif'; // 有的电脑上 image/* 选不到 HEIC 文件
  input.multiple = true;
  input.hidden = true;
  button.after(input);
  let limit = 0, level = 0, busy = false;

  function refresh() {
    const used = countImages(textarea.value);
    button.hidden = !limit;
    hint.hidden = !limit;
    button.disabled = busy || used >= limit;
    if (limit) {
      hint.textContent = `${IMAGE_LEVELS[level]}每${unit}最多放 ${limit} 张图片，已放 ${used} 张。`
        + '图片会压缩后插在光标处，方括号里可以写图片说明；删掉那一行就是不要这张图了。';
    }
  }

  function insertLine(url) {
    const head = textarea.value.slice(0, textarea.selectionStart);
    const before = !head ? '' : head.endsWith('\n\n') ? '' : head.endsWith('\n') ? '\n' : '\n\n';
    textarea.setRangeText(`${before}![](${url})\n\n`, textarea.selectionStart, textarea.selectionEnd, 'end');
  }

  button.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const files = [...input.files];
    input.value = '';
    const room = limit - countImages(textarea.value);
    if (!files.length || room <= 0) return;
    if (files.length > room) say(`最多还能放 ${room} 张，只传前 ${room} 张。`);
    busy = true;
    refresh();
    try {
      const chosen = files.slice(0, room);
      for (let i = 0; i < chosen.length; i++) {
        button.textContent = chosen.length > 1 ? `上传中 ${i + 1}/${chosen.length}…` : '上传中…';
        insertLine(await sendImage(await shrinkImage(chosen[i])));
        if (onInsert) onInsert();
      }
      if (files.length <= room) say('图片已插入，记得保存。');
    } catch (err) {
      say(errorText(err));
    }
    busy = false;
    button.textContent = '图片';
    refresh();
  });
  textarea.addEventListener('input', refresh);

  return {
    setLevel(info) {
      level = info.level || 0;
      limit = info.imageLimit || 0;
      refresh();
    },
    refresh,
  };
}
