// Game picker on the opening screen: a row of tiles (thumbnail of the first clue + title),
// newest first, scrolled with arrows / swipe. Replaces the old dropdown.
//
// Thumbnails live at Games/{name}/thumb.jpg. Any game without one gets it generated here in
// the browser from its first slide (0001.jpg) and saved through manage_games.php, so new
// uploads, replaced slides, and older games all fill in automatically once logged in.

const THUMB_WIDTH = 480;
let pickerGames = [];
let pickerBusy = false; // ignore clicks while a game's config is loading
const thumbsInFlight = new Set(); // games whose thumbnail is being generated right now

function pickerTrack() {
  return document.getElementById('game-picker-track');
}

function thumbUrl(game) {
  return `./Games/${encodeURIComponent(game.name)}/thumb.jpg?v=${game.thumbVersion}`;
}

function isAppUnlocked() {
  return getComputedStyle(document.getElementById('app-content')).display !== 'none';
}

async function loadSubfolders() {
  try {
    const response = await fetch('subfolders.php');
    pickerGames = await response.json();
  } catch (error) {
    console.error('Error loading games:', error);
    return;
  }
  renderPicker();
  renderResumeThumb(); // the game list may arrive after the resume banner is shown
  generateMissingThumbnails();
}

// Shows the icon of the saved game on the "Resume Previous Game?" banner
function renderResumeThumb() {
  const box = document.getElementById('resume-thumb');
  if (!box) return;
  let name = null;
  try {
    name = JSON.parse(localStorage.getItem('jeopardyGameState') || 'null')?.selectedFolderName;
  } catch (error) { /* unreadable saved state: no icon */ }
  const game = pickerGames.find(g => g.name === name);
  box.classList.toggle('hidden', !game);
  box.dataset.name = game ? game.name : '';
  if (game) fillThumb(box, game);
}

function renderPicker() {
  const track = pickerTrack();
  track.replaceChildren();

  if (!pickerGames.length) {
    track.appendChild(el('p', { class: 'picker-empty', text: 'No games yet. Use Manage Games to upload one.' }));
  }

  pickerGames.forEach(game => {
    const selected = game.name === selectedFolderName;
    const tile = el('button', {
      type: 'button',
      class: `game-tile${selected ? ' selected' : ''}`,
      role: 'radio',
      'aria-checked': String(selected),
      'data-name': game.name,
      title: game.name,
      onclick: () => selectGame(game.name),
      onkeydown: handleTileKey,
    }, [
      el('div', { class: 'game-tile-thumb' }),
      el('div', { class: 'game-tile-title', text: game.name }),
    ]);
    setTileThumb(tile, game);
    track.appendChild(tile);
  });

  track.scrollLeft = 0;
  const selectedTile = track.querySelector('.game-tile.selected');
  if (selectedTile) selectedTile.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  updatePickerArrows();
}

function setTileThumb(tile, game) {
  fillThumb(tile.querySelector('.game-tile-thumb'), game);
}

// Show the thumbnail if the game has one, otherwise a placeholder with the game's initial
function fillThumb(box, game) {
  box.replaceChildren();
  if (game.thumbVersion) {
    const img = el('img', { src: thumbUrl(game), alt: '', loading: 'lazy', draggable: 'false' });
    img.addEventListener('error', () => {
      box.replaceChildren(el('span', { class: 'game-tile-initial', text: game.name.charAt(0).toUpperCase() }));
    });
    box.appendChild(img);
  } else {
    box.appendChild(el('span', { class: 'game-tile-initial', text: game.name.charAt(0).toUpperCase() }));
  }
}

async function selectGame(name) {
  if (pickerBusy) return;
  pickerBusy = true;
  try {
    selectedFolderName = name;
    pickerTrack().querySelectorAll('.game-tile').forEach(tile => {
      const isSelected = tile.dataset.name === name;
      tile.classList.toggle('selected', isSelected);
      tile.setAttribute('aria-checked', String(isSelected));
    });

    // Try loading game.json first, fall back to categories.txt
    const configLoaded = await loadGameConfig(name);
    if (!configLoaded) {
      loadCategories(name);
    }

    // Show Step 2 (team configuration)
    document.getElementById('game-config-section').style.display = 'block';
  } finally {
    pickerBusy = false;
  }
}

function handleTileKey(event) {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
  const tiles = [...pickerTrack().querySelectorAll('.game-tile')];
  const next = tiles[tiles.indexOf(event.currentTarget) + (event.key === 'ArrowRight' ? 1 : -1)];
  if (next) {
    event.preventDefault();
    next.focus();
    next.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
  }
}

// ---- Arrows ----

function updatePickerArrows() {
  const track = pickerTrack();
  const picker = track.closest('.game-picker');
  const overflowing = track.scrollWidth > track.clientWidth + 1;
  picker.classList.toggle('no-scroll', !overflowing);
  picker.querySelector('.picker-prev').disabled = track.scrollLeft <= 1;
  picker.querySelector('.picker-next').disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 1;
}

function scrollPicker(direction) {
  const track = pickerTrack();
  const gap = parseFloat(getComputedStyle(track).columnGap) || 0;
  // One full "page" of tiles at a time
  track.scrollBy({ left: direction * (track.clientWidth + gap), behavior: 'smooth' });
}

document.addEventListener('DOMContentLoaded', () => {
  const track = pickerTrack();
  const picker = track.closest('.game-picker');
  picker.querySelector('.picker-prev').addEventListener('click', () => scrollPicker(-1));
  picker.querySelector('.picker-next').addEventListener('click', () => scrollPicker(1));
  track.addEventListener('scroll', updatePickerArrows, { passive: true });
  // Also fires when the picker first becomes visible (it renders while hidden behind the PIN
  // screen, where everything measures zero) and when the window is resized.
  new ResizeObserver(updatePickerArrows).observe(track);
});

// ---- Thumbnail generation ----

function loadImageElement(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load the first slide.'));
    img.src = url;
  });
}

// Builds the thumbnail from `slideFile` (the game's cover slide by default) and saves it.
// saveCover=true also records that slide as the game's chosen cover.
async function createThumbnail(game, slideFile = game.coverSlide || '0001.jpg', saveCover = false) {
  const version = game.slidesVersion ? `?v=${game.slidesVersion}` : '';
  const img = await loadImageElement(`./Games/${encodeURIComponent(game.name)}/${slideFile}${version}`);

  const canvas = document.createElement('canvas');
  canvas.width = THUMB_WIDTH;
  canvas.height = Math.round((img.naturalHeight * THUMB_WIDTH) / img.naturalWidth);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  const result = await uploadThumbnailCanvas(game, canvas, saveCover ? { cover: slideFile } : {});
  return result.thumbVersion;
}

// Uploads a thumbnail canvas for a game. `extra` carries an explicit cover choice:
// { cover: '0007.jpg' } for a slide, or { custom: '1' } for an uploaded picture.
async function uploadThumbnailCanvas(game, canvas, extra = {}) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  canvas.width = canvas.height = 0;

  const formData = new FormData();
  formData.append('action', 'set_thumbnail');
  formData.append('name', game.name);
  formData.append('thumb', blob, 'thumb.jpg');
  Object.entries(extra).forEach(([key, value]) => formData.append(key, value));
  return manageUpload(formData);
}

// Reads a picture file and returns a THUMB_WIDTH x 16:9 canvas, centre-cropped ("cover" fit).
// Throws an Error with a user-facing message if the picture can't be used.
async function pictureToCoverCanvas(file) {
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('That picture is too large (15 MB max).');
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (error) {
    throw new Error('Could not read that picture. Try a JPG or PNG.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = THUMB_WIDTH;
  canvas.height = Math.round((THUMB_WIDTH * 9) / 16);
  const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height);
  const w = bitmap.width * scale;
  const h = bitmap.height * scale;
  canvas.getContext('2d').drawImage(bitmap, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
  bitmap.close();
  return canvas;
}

// Refresh every place a game's thumbnail is shown (picker tile and Manage Games card)
function updateThumbViews(game) {
  // The picker and Manage Games keep separate copies of each game; keep both current
  [pickerGames, manageGamesList].forEach(list => list.forEach(other => {
    if (other.name === game.name) {
      other.thumbVersion = game.thumbVersion;
      other.coverSlide = game.coverSlide;
      other.customCover = game.customCover;
    }
  }));
  document.querySelectorAll('.game-tile, .manage-game, .resume-thumb').forEach(node => {
    if (node.dataset.name !== game.name) return;
    const box = node.querySelector('.game-tile-thumb');
    if (box) fillThumb(box, game);
  });
}

// Generates a thumbnail for each game in `games` that lacks one, one at a time. Needs the login
// session, so it runs after login and whenever a game list loads once logged in.
async function generateMissingThumbnails(games = pickerGames) {
  if (!isAppUnlocked()) return;
  for (const game of games.filter(g => !g.thumbVersion && !thumbsInFlight.has(g.name))) {
    thumbsInFlight.add(game.name);
    try {
      game.thumbVersion = await createThumbnail(game);
      updateThumbViews(game);
    } catch (error) {
      console.warn(`Thumbnail for "${game.name}" failed:`, error.message);
    } finally {
      thumbsInFlight.delete(game.name);
    }
  }
}
