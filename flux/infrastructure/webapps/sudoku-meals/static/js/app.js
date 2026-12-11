// ===== DEFAULT DATA =====
const DEFAULT_PROTEINS = ['Fish', 'Chicken', 'Beef'];
const DEFAULT_VEGS = ['Asparagus', 'Carrots', 'Spinach'];
const DEFAULT_STARCHES = ['Rice', 'Sweet Potato', 'White Potato'];

const DEFAULT_SPICE_PROFILES = [
  {
    id: 'mediterranean',
    name: 'Mediterranean Herb',
    spices: ['Garlic', 'Lemon zest', 'Oregano', 'Rosemary', 'Thyme', 'Black pepper'],
    pairs: 'Fish, chicken, asparagus, white potato'
  },
  {
    id: 'southwest',
    name: 'Smoky Southwest',
    spices: ['Smoked paprika', 'Cumin', 'Garlic powder', 'Chili powder', 'Onion powder', 'Cayenne'],
    pairs: 'Beef, chicken, sweet potato, carrots'
  },
  {
    id: 'curry',
    name: 'Warm Curry',
    spices: ['Turmeric', 'Cumin', 'Coriander', 'Ginger', 'Cinnamon', 'Cardamom'],
    pairs: 'Chicken, fish, carrots, spinach, rice, sweet potato'
  },
  {
    id: 'asian',
    name: 'Asian-Inspired',
    spices: ['Ginger', 'Garlic', 'Five spice', 'Sesame', 'White pepper', 'Red pepper flakes'],
    pairs: 'Beef, fish, spinach, rice, carrots'
  },
  {
    id: 'savory',
    name: 'Simple Savory',
    spices: ['Garlic powder', 'Onion powder', 'Italian seasoning', 'Salt', 'Black pepper', 'Dried parsley'],
    pairs: 'Everything'
  },
  {
    id: 'lemon-herb',
    name: 'Lemon Herb & Dill',
    spices: ['Dill', 'Lemon pepper', 'Garlic', 'Parsley', 'Chives', 'Capers'],
    pairs: 'Fish, asparagus, spinach, white potato, rice'
  }
];

// ===== STATE =====
let state = loadState();

function defaultState() {
  return {
    proteins: [...DEFAULT_PROTEINS],
    vegs: [...DEFAULT_VEGS],
    starches: [...DEFAULT_STARCHES],
    selectedSpices: [],
    checkedMeals: {},
    checkedShopping: {},
    customSpiceProfiles: [],
    lastSave: null
  };
}

function loadState() {
  try {
    const saved = localStorage.getItem('sudoku-meals-state');
    if (saved) {
      const parsed = JSON.parse(saved);
      // Ensure arrays
      parsed.proteins = parsed.proteins || [];
      parsed.vegs = parsed.vegs || [];
      parsed.starches = parsed.starches || [];
      parsed.selectedSpices = parsed.selectedSpices || [];
      parsed.checkedMeals = parsed.checkedMeals || {};
      parsed.checkedShopping = parsed.checkedShopping || {};
      parsed.customSpiceProfiles = parsed.customSpiceProfiles || [];
      return parsed;
    }
  } catch(e) {}
  return defaultState();
}

function saveState() {
  state.lastSave = Date.now();
  localStorage.setItem('sudoku-meals-state', JSON.stringify(state));
}

// ===== TABS =====
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('tab-' + btn.dataset.tab).classList.add('active');

    if (btn.dataset.tab === 'meals') renderMealMatrix();
    if (btn.dataset.tab === 'shopping') renderShopping();
    if (btn.dataset.tab === 'config') renderConfig();
    if (btn.dataset.tab === 'spices') renderSpiceGrid();
  });
});

// ===== CONFIG =====
function renderConfig() {
  renderSudokuGrid('protein', state.proteins, 'protein-cell');
  renderSudokuGrid('veg', state.vegs, 'veg-cell');
  renderSudokuGrid('starch', state.starches, 'starch-cell');
  updateComboPreview();
}

function renderSudokuGrid(type, items, cellClass) {
  const grid = document.getElementById(type === 'veg' ? 'veg-grid' : type === 'starch' ? 'starch-grid' : 'protein-grid');
  grid.innerHTML = '';
  const slotLabels = { protein: ['1A', '1B', '1C'], veg: ['2A', '2B', '2C'], starch: ['3A', '3B', '3C'] };
  items.forEach((item, i) => {
    const cell = document.createElement('div');
    cell.className = `sudoku-cell ${cellClass}`;
    const slotText = slotLabels[type][i] || '';
    cell.innerHTML = `
      <div class="cell-slot">slot ${slotText}</div>
      <input type="text" class="ingredient-input" data-type="${type}" data-index="${i}" value="${escHtml(item)}" placeholder="item">
      <button class="remove-cell-btn" data-action="remove-ingredient" data-type="${type}" data-index="${i}" title="Remove">×</button>
    `;
    grid.appendChild(cell);
  });
  // Fill empty slots with add buttons
  for (let i = items.length; i < 3; i++) {
    const cell = document.createElement('div');
    cell.className = `sudoku-cell ${cellClass}`;
    cell.innerHTML = `<button class="add-cell-btn" data-action="add-ingredient" data-type="${type}"><span class="plus">+</span>Add item</button>`;
    grid.appendChild(cell);
  }
}

function addIngredient(type) {
  const key = type === 'veg' ? 'vegs' : type === 'starch' ? 'starches' : 'proteins';
  if (state[key].length >= 3) { showToast('Max 3 items per category'); return; }
  state[key].push('');
  saveState();
  renderConfig();
  showToast(`Item added to ${type}`);
}

function updateIngredient(type, index, value) {
  const key = type === 'veg' ? 'vegs' : type === 'starch' ? 'starches' : 'proteins';
  state[key][index] = value.trim();
  saveState();
}

function removeIngredient(type, index) {
  const key = type === 'veg' ? 'vegs' : type === 'starch' ? 'starches' : 'proteins';
  state[key].splice(index, 1);
  saveState();
  renderConfig();
}

function handleIngredientKey(e, type, index) {
  if (e.key === 'Enter') {
    e.preventDefault();
    addIngredient(type);
  }
}

function saveConfig() {
  // Gather current values from inputs
  gatherFromInputs('protein', 'proteins');
  gatherFromInputs('veg', 'vegs');
  gatherFromInputs('starch', 'starches');
  saveState();
  showToast('Grid saved!');
}

function gatherFromInputs(type, stateKey) {
  const grid = document.getElementById(type === 'veg' ? 'veg-grid' : type === 'starch' ? 'starch-grid' : 'protein-grid');
  const inputs = grid.querySelectorAll('input[type="text"]');
  const values = Array.from(inputs).map(i => i.value.trim()).filter(v => v);
  state[stateKey] = values;
}

function resetConfig() {
  if (!confirm('Reset grid to default proteins, vegetables, and starches?')) return;
  state.proteins = [...DEFAULT_PROTEINS];
  state.vegs = [...DEFAULT_VEGS];
  state.starches = [...DEFAULT_STARCHES];
  saveState();
  renderConfig();
  showToast('Grid reset to defaults');
}

function updateComboPreview() {
  const count = state.proteins.length * state.vegs.length * state.starches.length;
  const el = document.getElementById('combo-count');
  if (el) el.textContent = state.proteins.length > 0 && state.vegs.length > 0 && state.starches.length > 0
    ? `${count} unique meals possible`
    : `Fill all 9 slots to see your combinations`;
  // Update combo display
  const preview = document.getElementById('combo-preview');
  if (preview) {
    const comboEl = preview.querySelector('.combo');
    if (comboEl) {
      const p = state.proteins.length > 0 ? state.proteins[0] : '—';
      const v = state.vegs.length > 0 ? state.vegs[0] : '—';
      const s = state.starches.length > 0 ? state.starches[0] : '—';
      comboEl.innerHTML = `<span class="protein-text">${escHtml(p)}</span> × <span class="veg-text">${escHtml(v)}</span> × <span class="starch-text">${escHtml(s)}</span>`;
    }
  }
}

// ===== SPICE PROFILES =====
function renderSpiceGrid() {
  const grid = document.getElementById('spice-grid');
  grid.innerHTML = '';

  const allProfiles = [...DEFAULT_SPICE_PROFILES, ...state.customSpiceProfiles];

  allProfiles.forEach(profile => {
    const isSelected = state.selectedSpices.includes(profile.id);
    const card = document.createElement('div');
    card.className = 'spice-card' + (isSelected ? ' selected' : '');

    let spicesHtml = profile.spices.map(s =>
      `<span class="spice-tag ${state.selectedSpices.includes(profile.id) ? 'selected' : ''}"
             title="Click to add/remove">${escHtml(s)}</span>`
    ).join('');

    card.innerHTML = `
      <div class="spice-card-header">
        <h4>${escHtml(profile.name)}</h4>
        <span style="font-family: 'IBM Plex Mono', monospace; font-size: 0.7rem; color: var(--text-dim)">${profile.spices.length} spices</span>
      </div>
      <div class="spice-tags">${spicesHtml}</div>
      <div class="spice-pairs">Pairs with: ${escHtml(profile.pairs)}</div>
    `;

    card.addEventListener('click', () => {
      toggleProfile(profile.id);
    });

    grid.appendChild(card);
  });

  // Add custom profile button
  const addCard = document.createElement('div');
  addCard.className = 'spice-card';
  addCard.style.borderStyle = 'dashed';
  addCard.style.borderColor = 'var(--border)';
  addCard.style.cursor = 'pointer';
  addCard.innerHTML = `
    <div class="spice-card-header">
      <h4 style="color: var(--text-dim)">+ Custom Profile</h4>
    </div>
    <div class="custom-spice-row">
      <input type="text" placeholder="Profile name" id="custom-name">
      <input type="text" placeholder="Spices (comma-separated)" id="custom-spices">
    </div>
    <div class="custom-spice-row" style="margin-top:0.4rem">
      <input type="text" placeholder="Pairs with..." id="custom-pairs" style="width:100%">
      <button class="custom-spice-btn" data-action="add-custom-profile">Add</button>
    </div>
  `;
  grid.appendChild(addCard);
}

function toggleProfile(profileId) {
  const idx = state.selectedSpices.indexOf(profileId);
  if (idx === -1) {
    state.selectedSpices.push(profileId);
  } else {
    state.selectedSpices.splice(idx, 1);
  }
  saveState();
  renderSpiceGrid();
}

function addCustomProfile() {
  const name = document.getElementById('custom-name').value.trim();
  const spicesStr = document.getElementById('custom-spices').value.trim();
  const pairs = document.getElementById('custom-pairs').value.trim();

  if (!name || !spicesStr) {
    showToast('Name and spices required');
    return;
  }

  const spices = spicesStr.split(',').map(s => s.trim()).filter(s => s);
  const profile = {
    id: 'custom-' + Date.now(),
    name,
    spices,
    pairs: pairs || 'All'
  };

  state.customSpiceProfiles.push(profile);
  state.selectedSpices.push(profile.id);
  saveState();
  renderSpiceGrid();
  showToast(`Custom profile "${name}" added`);
}

function saveSpices() {
  saveState();
  showToast('Spice profiles saved!');
}

// ===== MEAL MATRIX =====
function generateMealKey(protein, veg, starch) {
  return `${protein}||${veg}||${starch}`;
}

function renderMealMatrix() {
  gatherFromInputs('protein', 'proteins');
  gatherFromInputs('veg', 'vegs');
  gatherFromInputs('starch', 'starches');

  const container = document.getElementById('meal-matrix');
  container.innerHTML = '';

  // Header
  const header = document.createElement('div');
  header.className = 'matrix-header';
  header.innerHTML = '<div></div><div style="color:var(--accent-protein)">Protein</div><div style="color:var(--accent-veg)">Vegetable</div><div style="color:var(--accent-starch)">Starch</div>';
  container.appendChild(header);

  // Generate all combos
  let mealNum = 0;
  const allMeals = [];

  for (const protein of state.proteins) {
    for (const veg of state.vegs) {
      for (const starch of state.starches) {
        mealNum++;
        allMeals.push({ num: mealNum, protein, veg, starch });
      }
    }
  }

  // Stats
  const usedCount = Object.values(state.checkedMeals).filter(Boolean).length;
  const totalMeals = allMeals.length;
  const remaining = totalMeals - usedCount;

  document.getElementById('stat-total').textContent = totalMeals;
  document.getElementById('stat-used').textContent = usedCount;
  document.getElementById('stat-remaining').textContent = remaining;

  if (allMeals.length === 0) {
    container.innerHTML += '<div style="padding:2rem;text-align:center;color:var(--text-dim)">Add ingredients in the Grid tab to see your meals.</div>';
    return;
  }

  // Render rows
  allMeals.forEach(meal => {
    const isChecked = state.checkedMeals[generateMealKey(meal.protein, meal.veg, meal.starch)] || false;
    const row = document.createElement('div');
    row.className = 'matrix-row' + (isChecked ? ' dimmed' : '');
    row.style.cursor = 'pointer';
    row.innerHTML = `
      <div class="matrix-num">${meal.num}</div>
      <div class="matrix-cell protein-cell">${escHtml(meal.protein)}</div>
      <div class="matrix-cell veg-cell">${escHtml(meal.veg)}</div>
      <div class="matrix-cell starch-cell">${escHtml(meal.starch)}</div>
    `;
    row.addEventListener('click', () => toggleMeal(meal));
    container.appendChild(row);
  });

  // Reset recipe panel if no selection
  if (!window._selectedMeal) {
    document.getElementById('recipe-panel').innerHTML = '<div class="recipe-placeholder">Click a meal to see details</div>';
  }
}

function toggleMeal(meal) {
  const key = generateMealKey(meal.protein, meal.veg, meal.starch);
  state.checkedMeals[key] = !state.checkedMeals[key];
  saveState();
  window._selectedMeal = meal;
  renderMealMatrix();
  showRecipe(meal);
}

function showRecipe(meal) {
  const panel = document.getElementById('recipe-panel');
  const selectedSpices = state.selectedSpices.map(id => {
    const found = [...DEFAULT_SPICE_PROFILES, ...state.customSpiceProfiles].find(p => p.id === id);
    return found || null;
  }).filter(Boolean);

  let spicesHtml = '';
  if (selectedSpices.length > 0) {
    spicesHtml = selectedSpices.map(sp => {
      return `<div style="margin-top:0.75rem">
        <div style="font-family:'IBM Plex Mono',monospace;font-size:0.65rem;letter-spacing:0.1em;text-transform:uppercase;color:var(--accent-spice);margin-bottom:0.25rem">${escHtml(sp.name)}</div>
        <div style="font-size:0.85rem;color:var(--text-dim)">${sp.spices.join(' · ')}</div>
        <div style="font-size:0.8rem;color:var(--text-dim);font-style:italic;margin-top:0.15rem">Pairs with: ${escHtml(sp.pairs)}</div>
      </div>`;
    }).join('');
  }

  panel.innerHTML = `
    <h3>Meal #${meal.num} — ${escHtml(meal.protein)}</h3>
    <div class="recipe-detail">
      <div class="recipe-detail-item protein-detail">
        <div class="label">Protein</div>
        <div class="value">${escHtml(meal.protein)}</div>
      </div>
      <div class="recipe-detail-item veg-detail">
        <div class="label">Vegetable</div>
        <div class="value">${escHtml(meal.veg)}</div>
      </div>
      <div class="recipe-detail-item starch-detail">
        <div class="label">Starch</div>
        <div class="value">${escHtml(meal.starch)}</div>
      </div>
    </div>
    ${selectedSpices.length > 0 ? `<div style="border-top:1px solid var(--border);padding-top:0.75rem">${spicesHtml}</div>` : ''}
    <div style="margin-top:1rem;font-size:0.8rem;color:var(--text-dim);font-style:italic">
      ${state.checkedMeals[generateMealKey(meal.protein, meal.veg, meal.starch)] ? '✓ Used this week' : 'Not marked as used yet. Click again to toggle.'}
    </div>
  `;
}

// ===== SHOPPING LIST =====
function renderShopping() {
  gatherFromInputs('protein', 'proteins');
  gatherFromInputs('veg', 'vegs');
  gatherFromInputs('starch', 'starches');

  const grid = document.getElementById('shopping-grid');
  grid.innerHTML = '';

  // Ingredients section
  const sections = [
    { type: 'protein-s', label: 'Proteins', items: state.proteins, prefix: 'p_' },
    { type: 'veg-s', label: 'Vegetables', items: state.vegs, prefix: 'v_' },
    { type: 'starch-s', label: 'Starches', items: state.starches, prefix: 's_' }
  ];

  sections.forEach(section => {
    const card = document.createElement('div');
    card.className = `shopping-card ${section.type}`;
    card.innerHTML = `<h4>${escHtml(section.label)}</h4>`;

    section.items.forEach((item, i) => {
      const shopKey = `${section.prefix}${i}`;
      const isChecked = state.checkedShopping[shopKey] || false;
      const itemDiv = document.createElement('div');
      itemDiv.className = 'shopping-item';
      itemDiv.innerHTML = `
        <input type="checkbox" class="shop-check" ${isChecked ? 'checked' : ''}
               data-key="${shopKey}">
        <span class="${isChecked ? 'checked-item' : ''}">${escHtml(item)}</span>
      `;
      card.appendChild(itemDiv);
    });

    grid.appendChild(card);
  });

  // Spice profiles section
  const spiceCard = document.createElement('div');
  spiceCard.className = 'shopping-card spice-s';
  const spiceH4 = document.createElement('h4');
  spiceH4.textContent = 'Selected Spice Profiles';
  spiceCard.appendChild(spiceH4);

  const allProfiles = [...DEFAULT_SPICE_PROFILES, ...state.customSpiceProfiles];
  const selectedProfiles = allProfiles.filter(p => state.selectedSpices.includes(p.id));

  if (selectedProfiles.length > 0) {
    selectedProfiles.forEach(profile => {
      const headerSpan = document.createElement('div');
      headerSpan.style.fontWeight = '500';
      headerSpan.style.fontSize = '0.85rem';
      headerSpan.textContent = profile.name;
      spiceCard.appendChild(headerSpan);

      const spicesList = document.createElement('div');
      spicesList.style.paddingLeft = '1.5rem';
      spicesList.style.fontSize = '0.8rem';
      spicesList.style.color = 'var(--text-dim)';
      spicesList.style.marginBottom = '0.75rem';
      spicesList.textContent = profile.spices.join(' · ');
      spiceCard.appendChild(spicesList);
    });
  } else {
    const emptyMsg = document.createElement('div');
    emptyMsg.style.color = 'var(--text-dim)';
    emptyMsg.style.fontStyle = 'italic';
    emptyMsg.style.fontSize = '0.85rem';
    emptyMsg.textContent = 'Select spice profiles in the Spice Profiles tab';
    spiceCard.appendChild(emptyMsg);
  }

  grid.appendChild(spiceCard);

  // Custom ingredient input
  const addCard = document.createElement('div');
  addCard.className = 'shopping-card';
  addCard.style.borderTop = '3px solid var(--accent-shopping)';
  addCard.innerHTML = `
    <h4>Custom Items</h4>
    <div class="custom-spice-row">
      <input type="text" placeholder="Add custom item..." id="custom-shopping-item">
      <button class="custom-spice-btn" data-action="add-custom-shopping">Add</button>
    </div>
    <div id="custom-shopping-list" style="margin-top:0.75rem"></div>
  `;
  grid.appendChild(addCard);

  // Render custom items
  const customList = document.getElementById('custom-shopping-list');
  if (state.customShopping && state.customShopping.length > 0) {
    state.customShopping.forEach((item, i) => {
      const shopKey = `custom_${i}`;
      const isChecked = state.checkedShopping[shopKey] || false;
      const itemDiv = document.createElement('div');
      itemDiv.className = 'shopping-item';
      itemDiv.innerHTML = `
        <input type="checkbox" class="shop-check" ${isChecked ? 'checked' : ''}
               data-key="${shopKey}">
        <span class="${isChecked ? 'checked-item' : ''}">${escHtml(item)}</span>
        <button class="remove-btn" data-action="remove-custom-shopping" data-index="${i}" title="Remove">×</button>
      `;
      customList.appendChild(itemDiv);
    });
  }
}

function headerDiv(text) {
  const d = document.createElement('div');
  d.textContent = text;
  d.style.fontWeight = '500';
  d.style.fontSize = '0.85rem';
  return d;
}

function toggleShopping(key, el) {
  state.checkedShopping[key] = el.checked;
  saveState();
  el.parentElement.querySelector('span').classList.toggle('checked-item', el.checked);
}

function addCustomShopping() {
  const input = document.getElementById('custom-shopping-item');
  const val = input.value.trim();
  if (!val) return;

  if (!state.customShopping) state.customShopping = [];
  state.customShopping.push(val);
  input.value = '';
  saveState();
  renderShopping();
  showToast('Item added');
}

function removeCustomShopping(index) {
  state.customShopping.splice(index, 1);
  // Rebuild checkedShopping for custom items
  const newChecked = {};
  if (state.proteins) state.proteins.forEach((_, i) => { newChecked[`p_${i}`] = state.checkedShopping[`p_${i}`] || false; });
  if (state.vegs) state.vegs.forEach((_, i) => { newChecked[`v_${i}`] = state.checkedShopping[`v_${i}`] || false; });
  if (state.starches) state.starches.forEach((_, i) => { newChecked[`s_${i}`] = state.checkedShopping[`s_${i}`] || false; });
  if (state.customShopping) state.customShopping.forEach((_, i) => { newChecked[`custom_${i}`] = state.checkedShopping[`custom_${i}`] || false; });
  state.checkedShopping = newChecked;
  saveState();
  renderShopping();
}

function resetShopping() {
  if (!confirm('Clear all shopping checkoffs?')) return;
  state.checkedShopping = {};
  saveState();
  renderShopping();
  showToast('Shopping list reset');
}

function exportShopping() {
  gatherFromInputs('protein', 'proteins');
  gatherFromInputs('veg', 'vegs');
  gatherFromInputs('starch', 'starches');

  let text = '🛒 SUDOKU MEALS SHOPPING LIST\
';
  text += '═'.repeat(40) + '\
\
';

  text += 'PROTEINS\
';
  text += '──'.repeat(20) + '\
';
  state.proteins.forEach(item => {
    text += `  ${state.checkedShopping['p_' + state.proteins.indexOf(item)] ? '✓' : '□'} ${item}\
`;
  });

  text += '\
VEGETABLES\
';
  text += '──'.repeat(20) + '\
';
  state.vegs.forEach(item => {
    text += `  ${state.checkedShopping['v_' + state.vegs.indexOf(item)] ? '✓' : '□'} ${item}\
`;
  });

  text += '\
STARCHES\
';
  text += '──'.repeat(20) + '\
';
  state.starches.forEach(item => {
    text += `  ${state.checkedShopping['s_' + state.starches.indexOf(item)] ? '✓' : '□'} ${item}\
`;
  });

  if (state.customShopping && state.customShopping.length > 0) {
    text += '\
CUSTOM\
';
    text += '──'.repeat(20) + '\
';
    state.customShopping.forEach((item, i) => {
      text += `  ${state.checkedShopping['custom_' + i] ? '✓' : '□'} ${item}\
`;
    });
  }

  const selectedProfiles = state.selectedSpices.map(id => {
    return [...DEFAULT_SPICE_PROFILES, ...state.customSpiceProfiles].find(p => p.id === id);
  }).filter(Boolean);

  if (selectedProfiles.length > 0) {
    text += '\
SPICE PROFILES\
';
    text += '──'.repeat(20) + '\
';
    selectedProfiles.forEach(sp => {
      text += `\
  ${sp.name}\
`;
      text += '    ' + sp.spices.join(' · ') + '\
';
    });
  }

  navigator.clipboard.writeText(text).then(() => {
    showToast('Shopping list copied to clipboard!');
  }).catch(() => {
    // Fallback
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast('Shopping list copied!');
  });
}

// ===== UTILITIES =====
function escHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function showToast(msg) {
  // Simple toast
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = msg;
  toast.style.cssText = `
    position: fixed;
    bottom: 2rem;
    left: 50%;
    transform: translateX(-50%);
    background: var(--surface2);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 0.75rem 1.5rem;
    color: var(--text);
    font-family: 'IBM Plex Mono', monospace;
    font-size: 0.8rem;
    z-index: 9999;
    animation: toastIn 0.3s ease;
  `;
  document.body.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.3s';
    setTimeout(() => toast.remove(), 300);
  }, 2000);
}

// Add toast animation
const style = document.createElement('style');
style.textContent = `@keyframes toastIn { from { opacity:0; transform:translateX(-50%) translateY(10px); } to { opacity:1; transform:translateX(-50%) translateY(0); } }`;
document.head.appendChild(style);

// ===== EVENT DELEGATION (CSP-safe: no inline on* handlers) =====
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;
  const type = el.dataset.type;
  const raw = el.dataset.index;
  const index = typeof raw === 'undefined' ? undefined : Number(raw);
  if (a === 'save-config') saveConfig();
  else if (a === 'reset-config') resetConfig();
  else if (a === 'save-spices') saveSpices();
  else if (a === 'reset-shopping') resetShopping();
  else if (a === 'export-shopping') exportShopping();
  else if (a === 'add-ingredient') addIngredient(type);
  else if (a === 'remove-ingredient') removeIngredient(type, index);
  else if (a === 'add-custom-profile') addCustomProfile();
  else if (a === 'add-custom-shopping') addCustomShopping();
  else if (a === 'remove-custom-shopping') removeCustomShopping(index);
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (!el.classList) return;
  if (el.classList.contains('ingredient-input')) {
    updateIngredient(el.dataset.type, Number(el.dataset.index), el.value);
  } else if (el.classList.contains('shop-check')) {
    toggleShopping(el.dataset.key, el);
  }
});

document.addEventListener('keydown', (e) => {
  const el = e.target;
  if (!el.classList || !el.classList.contains('ingredient-input')) return;
  handleIngredientKey(e, el.dataset.type, Number(el.dataset.index));
});

// ===== INIT =====
renderConfig();
renderSpiceGrid();