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

function gameImageUrl(gameName, file) {
  return `./Games/${encodeURIComponent(gameName)}/${file}`;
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
  const toggle = (build) => {
    const wasOpen = !panel.classList.contains('hidden') && panel.dataset.kind === build.kind;
    panel.replaceChildren();
    if (wasOpen) {
      panel.classList.add('hidden');
      return;
    }
    panel.dataset.kind = build.kind;
    panel.appendChild(build.render(game));
    panel.classList.remove('hidden');
  };

  const badges = [];
  if (game.imageCount !== 53) {
    badges.push(el('span', { class: 'manage-badge warn', text: `${game.imageCount} of 53 images` }));
  }
  if (!game.hasConfig) {
    badges.push(el('span', { class: 'manage-badge', text: 'Legacy (no game.json)' }));
  }

  return el('div', { class: 'manage-game' }, [
    el('div', { class: 'manage-game-header' }, [
      el('div', {}, [
        el('h3', { text: game.name }),
        el('div', { class: 'manage-meta' }, [
          el('span', { text: game.categories.length ? game.categories.join(' · ') : 'No categories set' }),
        ]),
        el('div', { class: 'manage-meta' }, [
          el('span', { text: `Daily Double: category ${game.dailyDouble.category}, $${game.dailyDouble.pointValue}` }),
          el('span', { text: `Modified ${new Date(game.modified * 1000).toLocaleDateString()}` }),
          ...badges,
        ]),
      ]),
      el('div', { class: 'manage-actions' }, [
        el('button', { type: 'button', class: 'btn btn-secondary', text: 'View', onclick: () => toggle(viewPanel) }),
        el('button', { type: 'button', class: 'btn btn-secondary', text: 'Edit', onclick: () => toggle(editPanel) }),
        el('button', { type: 'button', class: 'btn btn-danger', text: 'Delete', onclick: () => deleteGame(game) }),
      ]),
    ]),
    panel,
  ]);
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
        el('div', { class: 'manage-slides' }, files.map(([caption, file]) =>
          el('figure', {}, [
            el('img', { src: gameImageUrl(game.name, file), alt: `${label} ${caption}`, loading: 'lazy' }),
            el('figcaption', { text: `${caption} (${file})` }),
          ])
        ))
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

// ---- Edit: rename, categories, Daily Double location ----

const editPanel = {
  kind: 'edit',
  render(game) {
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
