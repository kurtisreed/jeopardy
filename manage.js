// Manage Games: list, view, edit (rename / categories / Daily Double) and delete games.
// Talks to manage_games.php, which requires the PIN login session.

const POINT_VALUES = [100, 200, 300, 400, 500];
let manageGamesList = [];

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  });
  [].concat(children).forEach(child => child && node.appendChild(child));
  return node;
}

function gameImageUrl(game, file) {
  return `./Games/${encodeURIComponent(game.name)}/${file}` + (game.slidesVersion ? `?v=${game.slidesVersion}` : '');
}

function setManageStatus(message, isError = false) {
  const status = document.getElementById('manage-status');
  status.textContent = message || '';
  status.className = message ? `status-message ${isError ? 'error' : 'success'}` : '';
}

async function manageRequest(body) {
  const options = body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : { method: 'GET' };
  const response = await fetch('manage_games.php', options);
  let data;
  try {
    data = await response.json();
  } catch (e) {
    throw new Error(`Server error: ${response.status}`);
  }
  if (!data.success) throw new Error(data.message || `Server error: ${response.status}`);
  return data;
}

async function manageUpload(formData) {
  const response = await fetch('manage_games.php', { method: 'POST', body: formData });
  let data;
  try {
    data = await response.json();
  } catch (e) {
    throw new Error(`Server error: ${response.status}`);
  }
  if (!data.success) throw new Error(data.message || `Server error: ${response.status}`);
  return data;
}

async function openManageGames() {
  document.getElementById('openingmodal').style.display = 'none';
  document.getElementById('manageModal').style.display = 'block';
  setManageStatus('');
  await refreshManageList();
}

function closeManageGames() {
  document.getElementById('manageModal').style.display = 'none';
  // The game list may have changed, so any earlier selection is no longer reliable
  selectedFolderName = '';
  document.getElementById('game-config-section').style.display = 'none';
  returnToOpening();
}

function manageToUpload() {
  document.getElementById('manageModal').style.display = 'none';
  document.getElementById('uploadModal').style.display = 'block';
}

async function refreshManageList() {
  const list = document.getElementById('manage-list');
  try {
    manageGamesList = (await manageRequest()).games;
  } catch (error) {
    list.replaceChildren();
    setManageStatus(error.message, true);
    return;
  }
  renderManageList();
  generateMissingThumbnails(manageGamesList);
}

function renderManageList() {
  const list = document.getElementById('manage-list');
  list.replaceChildren();
  if (!manageGamesList.length) {
    list.appendChild(el('p', { class: 'manage-empty', text: 'No games yet. Use "Upload New Game" to add one.' }));
    return;
  }
  manageGamesList.forEach(game => list.appendChild(renderGameCard(game)));
}

function renderGameCard(game) {
  const panel = el('div', { class: 'manage-panel hidden' });
  const close = () => {
    panel.replaceChildren();
    panel.classList.add('hidden');
  };
  const toggle = (build) => {
    const wasOpen = !panel.classList.contains('hidden') && panel.dataset.kind === build.kind;
    if (wasOpen) {
      close();
      return;
    }
    panel.replaceChildren();
    panel.dataset.kind = build.kind;
    panel.appendChild(build.render(game, close));
    panel.classList.remove('hidden');
  };

  const badges = [];
  if (game.imageCount !== 53) {
    badges.push(el('span', { class: 'manage-badge warn', text: `${game.imageCount} of 53 images` }));
  }
  if (game.customCover) {
    badges.push(el('span', { class: 'manage-badge manage-custom-badge', text: 'Custom picture icon' }));
  }
  if (!game.hasConfig) {
    badges.push(el('span', { class: 'manage-badge', text: 'Legacy (no game.json)' }));
  }

  const thumb = el('div', { class: 'game-tile-thumb manage-thumb' });
  fillThumb(thumb, game);

  const pictureInput = el('input', { type: 'file', accept: 'image/*', class: 'hidden' });
  pictureInput.addEventListener('change', async () => {
    const file = pictureInput.files[0];
    pictureInput.value = ''; // so choosing the same picture again still fires
    if (file) await setCustomPicture(game, file, card);
  });
  const iconButtons = [
    el('button', { type: 'button', class: 'btn btn-secondary manage-icon-btn', text: 'Upload picture', title: 'Use your own picture as this game\'s icon', onclick: () => pictureInput.click() }),
  ];
  if (game.customCover) {
    iconButtons.push(el('button', { type: 'button', class: 'btn btn-secondary manage-icon-btn manage-reset-btn', text: 'Use first clue', onclick: () => resetCover(game, card) }));
  }
  const thumbColumn = el('div', { class: 'manage-thumb-col' }, [thumb, ...iconButtons, pictureInput]);

  const info = el('div', {}, [
    el('h3', { text: game.name }),
    el('div', { class: 'manage-meta' }, [
      el('span', { text: game.categories.length ? game.categories.join(' · ') : 'No categories set' }),
    ]),
    el('div', { class: 'manage-meta' }, [
      el('span', { text: `Daily Double: category ${game.dailyDouble.category}, $${game.dailyDouble.pointValue}` }),
      el('span', { text: `Modified ${new Date(game.modified * 1000).toLocaleDateString()}` }),
      ...badges,
    ]),
  ]);

  const actions = el('div', { class: 'manage-actions' }, [
    el('button', { type: 'button', class: 'btn btn-secondary', text: 'View', onclick: () => toggle(viewPanel) }),
    el('button', { type: 'button', class: 'btn btn-secondary', text: 'Edit', onclick: () => toggle(editPanel) }),
    el('button', { type: 'button', class: 'btn btn-secondary', text: 'Replace Slides', onclick: () => toggle(replacePanel) }),
    el('button', { type: 'button', class: 'btn btn-danger', text: 'Delete', onclick: () => deleteGame(game) }),
  ]);

  const card = el('div', { class: 'manage-game', 'data-name': game.name }, [
    el('div', { class: 'manage-game-row' }, [
      thumbColumn,
      el('div', { class: 'manage-game-main' }, [
        el('div', { class: 'manage-game-header' }, [info, actions]),
      ]),
    ]),
    panel,
  ]);
  return card;
}

// ---- View: mini board; click a cell (or a Final Jeopardy slide) to see its images ----

const viewPanel = {
  kind: 'view',
  render(game) {
    const preview = el('div', { class: 'manage-preview' }, [
      el('p', { class: 'manage-meta', text: 'Click a square to see its question and answer slides.' }),
    ]);

    const showSlides = (label, files) => {
      preview.replaceChildren(
        el('h4', { text: label }),
        el('div', { class: 'manage-slides' }, files.map(([caption, file]) => {
          const isCover = !game.customCover && (game.coverSlide || '0001.jpg') === file;
          const coverButton = el('button', {
            type: 'button',
            class: 'btn btn-secondary manage-cover-btn',
            text: isCover ? '✓ Current cover' : 'Use as cover',
          });
          if (isCover) {
            coverButton.disabled = true;
          } else {
            coverButton.addEventListener('click', () => setCover(game, file, coverButton, () => showSlides(label, files)));
          }
          return el('figure', {}, [
            el('img', { src: gameImageUrl(game, file), alt: `${label} ${caption}`, loading: 'lazy' }),
            el('figcaption', { text: `${caption} (${file})` }),
            coverButton,
          ]);
        }))
      );
    };

    const board = el('div', { class: 'manage-board' });
    for (let c = 0; c < 5; c++) {
      board.appendChild(el('div', { class: 'manage-board-cat', text: game.categories[c] || `Category ${c + 1}` }));
    }
    POINT_VALUES.forEach(points => {
      for (let c = 1; c <= 5; c++) {
        const slide = game.questions[`cat${c}`]?.[points];
        const isDD = game.dailyDouble.category === c && game.dailyDouble.pointValue === points;
        const cell = el('button', {
          type: 'button',
          class: `manage-board-cell${isDD ? ' dd' : ''}`,
          title: isDD ? 'Daily Double' : '',
          text: isDD ? `${points} DD` : String(points),
        });
        if (slide) {
          const files = isDD
            ? [['Question', game.dailyDouble.questionImage], ['Answer', game.dailyDouble.answerImage]]
            : [['Question', slide.question], ['Answer', slide.answer]];
          cell.addEventListener('click', () =>
            showSlides(`${game.categories[c - 1] || 'Category ' + c} — $${points}${isDD ? ' (Daily Double)' : ''}`, files));
        } else {
          cell.disabled = true;
        }
        board.appendChild(cell);
      }
    });

    const fj = game.finalJeopardy;
    const fjButton = el('button', {
      type: 'button',
      class: 'btn btn-secondary',
      text: 'Final Jeopardy slides',
      onclick: () => showSlides('Final Jeopardy', [['Category', fj.categoryImage], ['Clue', fj.clueImage], ['Answer', fj.answerImage]]),
    });

    return el('div', {}, [board, el('div', { class: 'manage-fj' }, [fjButton]), preview]);
  },
};

// Use an uploaded picture as the game's icon (centre-cropped to 16:9)
async function setCustomPicture(game, file, card) {
  setManageStatus('');
  try {
    const canvas = await pictureToCoverCanvas(file);
    const result = await uploadThumbnailCanvas(game, canvas, { custom: '1' });
    Object.assign(game, { thumbVersion: result.thumbVersion, coverSlide: result.coverSlide, customCover: true });
    updateThumbViews(game);
    card.replaceWith(renderGameCard(game)); // refresh the card so its buttons and badge match
    setManageStatus(`Icon for "${game.name}" is now your picture.`);
  } catch (error) {
    setManageStatus(error.message, true);
  }
}

// Go back to the first clue as the icon
async function resetCover(game, card) {
  setManageStatus('');
  try {
    game.thumbVersion = await createThumbnail(game, '0001.jpg', true);
    Object.assign(game, { coverSlide: '0001.jpg', customCover: false });
    updateThumbViews(game);
    card.replaceWith(renderGameCard(game));
    setManageStatus(`Icon for "${game.name}" is back to the first clue.`);
  } catch (error) {
    setManageStatus(error.message, true);
  }
}

// Make `file` the game's cover: build the thumbnail from it and remember the choice
async function setCover(game, file, button, rerender) {
  button.disabled = true;
  button.textContent = 'Saving...';
  setManageStatus('');
  try {
    game.thumbVersion = await createThumbnail(game, file, true);
    const hadCustom = game.customCover;
    game.coverSlide = file;
    game.customCover = false;
    updateThumbViews(game);
    if (hadCustom) {
      // The card's "Custom picture" badge and "Use first clue" button no longer apply
      const card = document.querySelector(`.manage-game[data-name="${CSS.escape(game.name)}"]`);
      card?.querySelector('.manage-reset-btn')?.remove();
      card?.querySelector('.manage-custom-badge')?.remove();
    }
    setManageStatus(`Cover for "${game.name}" is now slide ${file}.`);
    rerender();
  } catch (error) {
    setManageStatus(error.message, true);
    button.disabled = false;
    button.textContent = 'Use as cover';
  }
}

// ---- Edit: rename, categories, Daily Double location ----

const editPanel = {
  kind: 'edit',
  render(game, close) {
    const nameInput = el('input', { type: 'text', maxlength: '50', value: game.name, required: '' });
    const catInputs = [0, 1, 2, 3, 4].map(i =>
      el('input', { type: 'text', maxlength: '100', value: game.categories[i] || '', required: '', placeholder: `Category ${i + 1}` }));

    const ddCategory = el('select', {}, [1, 2, 3, 4, 5].map(i => {
      const option = el('option', { value: String(i), text: `Category ${i}${game.categories[i - 1] ? ` – ${game.categories[i - 1]}` : ''}` });
      if (i === game.dailyDouble.category) option.selected = true;
      return option;
    }));
    const ddValue = el('select', {}, POINT_VALUES.map(v => {
      const option = el('option', { value: String(v), text: `$${v}` });
      if (v === game.dailyDouble.pointValue) option.selected = true;
      return option;
    }));

    const field = (label, input) => el('div', { class: 'form-group' }, [el('label', { text: label }), input]);

    const form = el('form', { class: 'manage-edit' }, [
      field('Game name', nameInput),
      ...catInputs.map((input, i) => field(`Category ${i + 1}`, input)),
      el('div', { class: 'manage-dd-row' }, [field('Daily Double category', ddCategory), field('Daily Double value', ddValue)]),
      el('div', { class: 'manage-actions' }, [
        el('button', { type: 'submit', class: 'btn btn-gold', text: 'Save Changes' }),
        el('button', { type: 'button', class: 'btn btn-secondary', text: 'Cancel', onclick: close }),
      ]),
    ]);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = form.querySelector('button[type=submit]');
      submit.disabled = true;
      try {
        const result = await manageRequest({
          action: 'update',
          name: game.name,
          newName: nameInput.value,
          categories: catInputs.map(input => input.value),
          dailyDouble: { category: Number(ddCategory.value), pointValue: Number(ddValue.value) },
        });
        if (result.game.name !== game.name) syncSavedGame(game.name, result.game.name);
        setManageStatus(`Saved "${result.game.name}".`);
        await refreshManageList();
      } catch (error) {
        setManageStatus(error.message, true);
        submit.disabled = false;
      }
    });

    return form;
  },
};

// ---- Replace slides: swap in a new set of 53 slides (PDF or ZIP), keeping name/categories/Daily Double ----

const replacePanel = {
  kind: 'replace',
  render(game) {
    const fileInput = el('input', { type: 'file', accept: '.pdf,.zip,application/pdf,application/zip', required: '' });
    const progressText = el('p', { class: 'manage-meta hidden' });
    const bar = el('div', { class: 'manage-progress-bar' });
    const progress = el('div', { class: 'manage-progress hidden' }, [bar]);
    const submit = el('button', { type: 'submit', class: 'btn btn-gold', text: 'Replace Slides' });

    const form = el('form', { class: 'manage-edit' }, [
      el('p', { class: 'manage-meta', text: 'Upload a 53-page PDF or a ZIP of 53 JPEGs. All existing slides are overwritten; the name, categories and Daily Double stay as they are.' }),
      el('div', { class: 'form-group' }, [el('label', { text: 'New slides (PDF or ZIP)' }), fileInput]),
      progressText,
      progress,
      el('div', { class: 'manage-actions' }, [submit]),
    ]);

    const setProgress = (text, percent) => {
      progressText.textContent = text;
      progressText.classList.remove('hidden');
      progress.classList.remove('hidden');
      bar.style.width = `${percent}%`;
    };

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const file = fileInput.files[0];
      if (!file) return;
      if (!window.confirm(`Replace all slides in "${game.name}" with the contents of "${file.name}"?\n\nThe existing slides will be overwritten and this cannot be undone.`)) return;

      submit.disabled = true;
      fileInput.disabled = true;
      setManageStatus('');
      try {
        let upload = file;
        if (/\.pdf$/i.test(file.name)) {
          setProgress('Reading PDF...', 0);
          upload = await convertPdfToZip(file, (page, total) =>
            setProgress(`Rendering page ${page} of ${total}...`, Math.round((page / total) * 90)));
        } else if (!/\.zip$/i.test(file.name)) {
          throw new Error('Please choose a PDF or a ZIP file.');
        }

        setProgress('Uploading...', 95);
        const formData = new FormData();
        formData.append('action', 'replace_slides');
        formData.append('name', game.name);
        formData.append('slides', upload, upload.name || 'slides.zip');
        await manageUpload(formData);

        setManageStatus(`Replaced the slides in "${game.name}".`);
        await refreshManageList();
      } catch (error) {
        setManageStatus(error.message, true);
        progress.classList.add('hidden');
        progressText.classList.add('hidden');
        submit.disabled = false;
        fileInput.disabled = false;
      }
    });

    return form;
  },
};

// ---- Delete ----

async function deleteGame(game) {
  const hasSaved = savedGameName() === game.name;
  const message = `Permanently delete "${game.name}"?\n\nAll of its slides and settings will be removed. This cannot be undone.`
    + (hasSaved ? '\n\nYour saved in-progress game for it will also be discarded.' : '');
  if (!window.confirm(message)) return;

  try {
    await manageRequest({ action: 'delete', name: game.name });
    if (hasSaved) syncSavedGame(game.name, null);
    setManageStatus(`Deleted "${game.name}".`);
    await refreshManageList();
  } catch (error) {
    setManageStatus(error.message, true);
  }
}

// ---- Keep the "Resume Previous Game" state consistent with renames / deletes ----

function savedGameName() {
  try {
    return JSON.parse(localStorage.getItem('jeopardyGameState'))?.selectedFolderName || null;
  } catch (e) {
    return null;
  }
}

function syncSavedGame(oldName, newName) {
  if (savedGameName() !== oldName) return;
  if (newName === null) {
    clearSavedGame();
    return;
  }
  try {
    const state = JSON.parse(localStorage.getItem('jeopardyGameState'));
    state.selectedFolderName = newName;
    localStorage.setItem('jeopardyGameState', JSON.stringify(state));
    checkForSavedGame();
  } catch (e) {
    // Saved state unreadable; leave it for the normal resume flow to handle
  }
}
