// Game icon on the Upload New Game screen. Once a PDF/ZIP is chosen it previews the icon that
// will be used (the first clue by default), and lets you pick any other slide from the file or
// upload your own picture. The finished thumbnail is sent along with the upload
// (see appendCoverToFormData, called from handleUploadFormSubmit).

const coverState = {
  source: null,    // { numPages, render(n, width) -> canvas } for the chosen PDF/ZIP
  choice: null,    // { type: 'slide', slide: n } or { type: 'custom', name }
  canvas: null,    // THUMB_WIDTH-wide canvas of the current choice
  gridToken: 0,    // bumps whenever the file changes, to stop stale grid rendering
};

const coverEl = id => document.getElementById(id);

function padSlide(n) {
  return String(n).padStart(4, '0');
}

// ---- Sources: render slide n of the chosen file at a given width ----

function scaleToCanvas(drawable, srcWidth, srcHeight, width) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.round((srcHeight * width) / srcWidth);
  canvas.getContext('2d').drawImage(drawable, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function openPdfSource(file) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  return {
    numPages: pdf.numPages,
    async render(n, width) {
      const page = await pdf.getPage(n);
      const scale = width / page.getViewport({ scale: 1 }).width;
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      return canvas;
    },
  };
}

async function openZipSource(file) {
  const zip = await JSZip.loadAsync(file);
  const entries = {};
  zip.forEach((path, entry) => {
    const match = entry.dir ? null : path.split('/').pop().match(/^(\d{4})\.jpg$/i);
    if (match) entries[Number(match[1])] = entry;
  });
  if (!Object.keys(entries).length) throw new Error('No slides found in the ZIP.');
  return {
    numPages: 53,
    async render(n, width) {
      if (!entries[n]) throw new Error(`Slide ${n} is not in the ZIP.`);
      const bitmap = await createImageBitmap(await entries[n].async('blob'));
      const canvas = scaleToCanvas(bitmap, bitmap.width, bitmap.height, width);
      bitmap.close();
      return canvas;
    },
  };
}

// ---- Preview + label ----

function showCoverCanvas(canvas, label) {
  coverState.canvas = canvas;
  const box = coverEl('cover-preview');
  box.replaceChildren(canvas);
  coverEl('cover-label').textContent = label;
  coverEl('cover-reset-btn').classList.toggle('hidden', coverState.choice?.type === 'slide' && coverState.choice.slide === 1);
}

async function chooseSlide(n) {
  try {
    const canvas = await coverState.source.render(n, THUMB_WIDTH);
    coverState.choice = { type: 'slide', slide: n };
    showCoverCanvas(canvas, n === 1 ? 'First clue slide (default)' : `Slide ${n}`);
  } catch (error) {
    coverEl('cover-error').textContent = error.message;
  }
}

// ---- Slide chooser grid (rendered lazily, one slide at a time) ----

async function fillCoverGrid() {
  const grid = coverEl('cover-grid');
  const token = ++coverState.gridToken;
  grid.replaceChildren();
  const cells = [];
  for (let n = 1; n <= coverState.source.numPages; n++) {
    const cell = el('button', { type: 'button', class: 'cover-grid-cell', title: `Use slide ${n}`, onclick: () => {
      chooseSlide(n);
      grid.classList.add('hidden');
    } }, [el('span', { class: 'cover-grid-num', text: String(n) })]);
    grid.appendChild(cell);
    cells.push(cell);
  }
  for (let n = 1; n <= cells.length; n++) {
    if (token !== coverState.gridToken) return; // a different file was chosen meanwhile
    try {
      const canvas = await coverState.source.render(n, 160);
      cells[n - 1].insertBefore(canvas, cells[n - 1].firstChild);
    } catch (error) {
      cells[n - 1].disabled = true;
    }
  }
}

function toggleCoverGrid() {
  const grid = coverEl('cover-grid');
  const opening = grid.classList.contains('hidden');
  grid.classList.toggle('hidden', !opening);
  if (opening && !grid.children.length) fillCoverGrid();
}

// ---- Custom picture: centre-cropped to 16:9 ----

async function useCustomPicture(file) {
  coverEl('cover-error').textContent = '';
  if (file.size > 15 * 1024 * 1024) {
    coverEl('cover-error').textContent = 'That picture is too large (15 MB max).';
    return;
  }
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = THUMB_WIDTH;
    canvas.height = Math.round((THUMB_WIDTH * 9) / 16);
    // "cover" fit: scale to fill the 16:9 frame, trimming whatever overflows
    const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height);
    const w = bitmap.width * scale;
    const h = bitmap.height * scale;
    canvas.getContext('2d').drawImage(bitmap, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    bitmap.close();
    coverState.choice = { type: 'custom', name: file.name };
    showCoverCanvas(canvas, `Your picture (${file.name})`);
    coverEl('cover-grid').classList.add('hidden');
  } catch (error) {
    coverEl('cover-error').textContent = 'Could not read that picture. Try a JPG or PNG.';
  }
}

// ---- Wiring ----

async function handleUploadFileChosen(file) {
  coverState.gridToken++;
  coverState.source = null;
  coverState.choice = null;
  coverState.canvas = null;
  coverEl('cover-grid').replaceChildren();
  coverEl('cover-grid').classList.add('hidden');
  coverEl('cover-error').textContent = '';

  const group = coverEl('cover-group');
  if (!file) {
    group.classList.add('hidden');
    return;
  }

  const isPdf = /\.pdf$/i.test(file.name);
  const isZip = /\.zip$/i.test(file.name);
  if (!isPdf && !isZip) {
    group.classList.add('hidden');
    return;
  }

  group.classList.remove('hidden');
  coverEl('cover-preview').replaceChildren(el('span', { class: 'cover-loading', text: 'Loading preview...' }));
  coverEl('cover-label').textContent = '';
  try {
    coverState.source = isPdf ? await openPdfSource(file) : await openZipSource(file);
    if (coverEl('pdf_file').files[0] !== file) return; // another file was picked while loading
    await chooseSlide(1);
  } catch (error) {
    // No preview (e.g. unreadable file); the upload itself will report the real problem
    group.classList.add('hidden');
    console.warn('Icon preview unavailable:', error.message);
  }
}

// Called by handleUploadFormSubmit: adds the thumbnail and which slide (or custom picture) it is
async function appendCoverToFormData(formData) {
  if (!coverState.canvas || !coverState.choice) return;
  const blob = await new Promise(resolve => coverState.canvas.toBlob(resolve, 'image/jpeg', 0.8));
  if (!blob) return;
  formData.append('thumb', blob, 'thumb.jpg');
  if (coverState.choice.type === 'custom') {
    formData.append('cover_custom', '1');
  } else {
    formData.append('cover_slide', `${padSlide(coverState.choice.slide)}.jpg`);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  coverEl('pdf_file').addEventListener('change', event => handleUploadFileChosen(event.target.files[0]));
  coverEl('cover-choose-btn').addEventListener('click', toggleCoverGrid);
  coverEl('cover-reset-btn').addEventListener('click', () => {
    coverEl('cover-error').textContent = '';
    coverEl('cover-grid').classList.add('hidden');
    chooseSlide(1);
  });
  coverEl('cover-upload-btn').addEventListener('click', () => coverEl('cover-image-input').click());
  // Stop background slide rendering once the upload starts, so it doesn't compete with conversion
  coverEl('uploadForm').addEventListener('submit', () => { coverState.gridToken++; });
  coverEl('cover-image-input').addEventListener('change', event => {
    const file = event.target.files[0];
    if (file) useCustomPicture(file);
    event.target.value = ''; // so choosing the same picture again still fires
  });
});
