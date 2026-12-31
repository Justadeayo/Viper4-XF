/* ViPER FX — KernelSU WebUI
 *
 * Talks to the DSP through bin/viperctl.sh. Writes are queued and sent one at
 * a time so dragging a slider does not start a root shell for every pixel.
 * There is no background polling: the page only runs commands when you act.
 */
(() => {
  'use strict';

  const MODDIR = '/data/adb/modules/Viper4-XF';
  const CTL = `${MODDIR}/bin/viperctl.sh`;
  const WRITE_DEBOUNCE_MS = 120;

  // Parameters the module exposes. Ranges and defaults mirror the DSP
  // defaults used by ViPER4Android. Values are sent to the DSP as-is.
  //   kind: 'bool' | 'range' | 'select'
  const GROUPS = [
    {
      id: 'limiter',
      title: 'Output',
      desc: 'Master limiter, volume and balance.',
      params: [
        { id: '0x10110', type: 'f', kind: 'range', label: 'Limiter threshold', min: 0.3, max: 1.0, step: 0.01, def: 1.0, digits: 2 },
        { id: '0x10111', type: 'f', kind: 'range', label: 'Output volume', min: 0.0, max: 2.0, step: 0.01, def: 1.0, digits: 2 },
        { id: '0x10112', type: 'f', kind: 'range', label: 'Channel pan', min: -1.0, max: 1.0, step: 0.01, def: 0.0, digits: 2, hint: 'Negative favors left, positive favors right.' },
      ],
    },
    {
      id: 'gain',
      title: 'Playback gain',
      desc: 'Automatic gain control that evens out loudness.',
      params: [
        { id: '0x10120', type: 'b', kind: 'bool', label: 'Enable playback gain', def: false },
        { id: '0x10121', type: 'f', kind: 'range', label: 'Strength', min: 0.5, max: 3.0, step: 0.01, def: 1.0, digits: 2 },
        { id: '0x10122', type: 'f', kind: 'range', label: 'Max gain', min: 1.0, max: 10.0, step: 0.05, def: 1.0, digits: 2 },
        { id: '0x10123', type: 'f', kind: 'range', label: 'Output threshold', min: 0.3, max: 1.0, step: 0.01, def: 1.0, digits: 2 },
      ],
    },
    {
      id: 'bass',
      title: 'Bass',
      desc: 'ViPER bass enhancement.',
      params: [
        { id: '0x10160', type: 'b', kind: 'bool', label: 'Enable bass', def: false },
        {
          id: '0x10161', type: 'i', kind: 'select', label: 'Mode', def: 0,
          options: [[0, 'Natural'], [1, 'Pure Bass+'], [2, 'Subwoofer']],
        },
        { id: '0x10162', type: 'i', kind: 'range', label: 'Frequency', min: 15, max: 150, step: 1, def: 60, digits: 0, unit: 'Hz' },
        { id: '0x10163', type: 'f', kind: 'range', label: 'Gain', min: 0.5, max: 10.0, step: 0.05, def: 0.5, digits: 2 },
        { id: '0x10164', type: 'b', kind: 'bool', label: 'Anti-pop', def: false, hint: 'Reduces the click when bass switches on or off.' },
      ],
    },
    {
      id: 'clarity',
      title: 'Clarity',
      desc: 'High-frequency detail and presence.',
      params: [
        { id: '0x10230', type: 'b', kind: 'bool', label: 'Enable clarity', def: false },
        {
          id: '0x10231', type: 'i', kind: 'select', label: 'Mode', def: 0,
          options: [[0, 'Natural'], [1, 'OZone+'], [2, 'XHiFi']],
        },
        { id: '0x10232', type: 'f', kind: 'range', label: 'Gain', min: 0.0, max: 4.5, step: 0.05, def: 0.5, digits: 2 },
      ],
    },
    {
      id: 'tube',
      title: 'Tube',
      desc: 'Warm analog saturation.',
      params: [
        { id: '0x10250', type: 'b', kind: 'bool', label: 'Enable tube', def: false },
        {
          id: '0x10251', type: 'i', kind: 'select', label: 'Model', def: 0,
          options: [[0, 'Model 1'], [1, 'Model 2'], [2, 'Model 3']],
        },
        { id: '0x10252', type: 'f', kind: 'range', label: 'Drive', min: 0.0, max: 1.0, step: 0.01, def: 0.5, digits: 2 },
        { id: '0x10253', type: 'f', kind: 'range', label: 'Mix', min: 0.0, max: 1.0, step: 0.01, def: 0.3, digits: 2 },
      ],
    },
    {
      id: 'lufs',
      title: 'LUFS targeting',
      desc: 'Keeps loudness near a target level.',
      params: [
        { id: '0x10130', type: 'b', kind: 'bool', label: 'Enable LUFS targeting', def: false },
        { id: '0x10131', type: 'f', kind: 'range', label: 'Target', min: -24.0, max: -8.0, step: 0.5, def: -14.0, digits: 1, unit: 'LUFS' },
        { id: '0x10132', type: 'f', kind: 'range', label: 'Max gain', min: 0.0, max: 12.0, step: 0.1, def: 6.0, digits: 1, unit: 'dB' },
        { id: '0x10133', type: 'i', kind: 'select', label: 'Speed', def: 1, options: [[0, 'Slow'], [1, 'Medium'], [2, 'Fast']] },
      ],
    },
    {
      id: 'spectrum',
      title: 'Spectrum extension',
      desc: 'Rebuilds high frequencies lost in compression.',
      params: [
        { id: '0x10190', type: 'b', kind: 'bool', label: 'Enable spectrum extension', def: false },
        { id: '0x10191', type: 'i', kind: 'range', label: 'Strength', min: 2200, max: 8200, step: 100, def: 7600, digits: 0 },
        { id: '0x10192', type: 'f', kind: 'range', label: 'Exciter', min: 0.0, max: 6.0, step: 0.05, def: 0.0, digits: 2 },
      ],
    },
    {
      id: 'field',
      title: 'Field surround',
      desc: 'Widens the stereo field for a speaker-like image.',
      params: [
        { id: '0x101D0', type: 'b', kind: 'bool', label: 'Enable field surround', def: false },
        { id: '0x101D1', type: 'f', kind: 'range', label: 'Widening', min: 0.0, max: 8.0, step: 0.05, def: 0.0, digits: 2 },
        { id: '0x101D2', type: 'f', kind: 'range', label: 'Mid image', min: 1.0, max: 2.0, step: 0.01, def: 1.5, digits: 2 },
        { id: '0x101D3', type: 'i', kind: 'range', label: 'Depth', min: 200, max: 950, step: 5, def: 200, digits: 0 },
      ],
    },
    {
      id: 'diff',
      title: 'Differential surround',
      desc: 'Adds a delayed, phase-shifted signal for depth.',
      params: [
        { id: '0x101E0', type: 'b', kind: 'bool', label: 'Enable differential surround', def: false },
        { id: '0x101E1', type: 'f', kind: 'range', label: 'Delay', min: 1.0, max: 20.0, step: 0.1, def: 5.0, digits: 1, unit: 'ms' },
        { id: '0x101E2', type: 'b', kind: 'bool', label: 'Reverse channels', def: false },
        { id: '0x101E3', type: 'f', kind: 'range', label: 'Wet/dry mix', min: 0.0, max: 1.0, step: 0.01, def: 1.0, digits: 2 },
        { id: '0x101E4', type: 'i', kind: 'range', label: 'Low-pass cutoff', min: 0, max: 20000, step: 100, def: 0, digits: 0, unit: 'Hz' },
      ],
    },
    {
      id: 'stereo',
      title: 'Stereo imager',
      desc: 'Sets stereo width separately for low, mid and high bands.',
      params: [
        { id: '0x101F0', type: 'b', kind: 'bool', label: 'Enable stereo imager', def: false },
        { id: '0x101F1', type: 'f', kind: 'range', label: 'Low width', min: 0.0, max: 2.0, step: 0.01, def: 1.0, digits: 2 },
        { id: '0x101F2', type: 'f', kind: 'range', label: 'Mid width', min: 0.0, max: 2.0, step: 0.01, def: 1.0, digits: 2 },
        { id: '0x101F3', type: 'f', kind: 'range', label: 'High width', min: 0.0, max: 2.0, step: 0.01, def: 1.0, digits: 2 },
        { id: '0x101F4', type: 'i', kind: 'range', label: 'Low crossover', min: 80, max: 400, step: 10, def: 200, digits: 0, unit: 'Hz' },
        { id: '0x101F5', type: 'i', kind: 'range', label: 'High crossover', min: 2000, max: 8000, step: 100, def: 4000, digits: 0, unit: 'Hz' },
      ],
    },
    {
      id: 'headphone',
      title: 'Headphone surround+',
      desc: 'Virtual surround for headphones.',
      params: [
        { id: '0x10200', type: 'b', kind: 'bool', label: 'Enable headphone surround+', def: false },
        { id: '0x10201', type: 'i', kind: 'range', label: 'Quality', min: 0, max: 4, step: 1, def: 0, digits: 0, hint: 'Higher values use more processing.' },
      ],
    },
    {
      id: 'reverb',
      title: 'Reverberation',
      desc: 'Room reverb for added space.',
      params: [
        { id: '0x10210', type: 'b', kind: 'bool', label: 'Enable reverberation', def: false },
        { id: '0x10211', type: 'f', kind: 'range', label: 'Room size', min: 0.0, max: 1.0, step: 0.01, def: 0.0, digits: 2 },
        { id: '0x10212', type: 'f', kind: 'range', label: 'Width', min: 0.0, max: 1.0, step: 0.01, def: 0.0, digits: 2 },
        { id: '0x10213', type: 'f', kind: 'range', label: 'Damp', min: 0.0, max: 1.0, step: 0.01, def: 0.5, digits: 2 },
        { id: '0x10214', type: 'f', kind: 'range', label: 'Wet', min: 0.0, max: 1.0, step: 0.01, def: 0.0, digits: 2 },
        { id: '0x10215', type: 'f', kind: 'range', label: 'Dry', min: 0.0, max: 1.0, step: 0.01, def: 1.0, digits: 2 },
      ],
    },
    {
      id: 'dynsys',
      title: 'Dynamic system',
      desc: 'Adjusts bass and treble response to playback level.',
      params: [
        { id: '0x10220', type: 'b', kind: 'bool', label: 'Enable dynamic system', def: false },
        { id: '0x10227', type: 'f', kind: 'range', label: 'Strength', min: 0.0, max: 1.0, step: 0.01, def: 0.5, digits: 2 },
        { id: '0x10221', type: 'i', kind: 'range', label: 'Bass X low', min: 0, max: 2400, step: 10, def: 100, digits: 0, unit: 'Hz' },
        { id: '0x10222', type: 'i', kind: 'range', label: 'Bass X high', min: 0, max: 12000, step: 50, def: 5600, digits: 0, unit: 'Hz' },
        { id: '0x10223', type: 'i', kind: 'range', label: 'Bass Y low', min: 0, max: 200, step: 1, def: 40, digits: 0 },
        { id: '0x10224', type: 'i', kind: 'range', label: 'Bass Y high', min: 0, max: 300, step: 1, def: 80, digits: 0 },
        { id: '0x10225', type: 'f', kind: 'range', label: 'Side gain low', min: 0.0, max: 1.0, step: 0.01, def: 0.5, digits: 2 },
        { id: '0x10226', type: 'f', kind: 'range', label: 'Side gain high', min: 0.0, max: 1.0, step: 0.01, def: 0.5, digits: 2 },
      ],
      devicePresets: [
        { name: 'Extreme Headphone (v2)', values: { '0x10221': 140, '0x10222': 6200, '0x10223': 40, '0x10224': 60, '0x10225': 0.1, '0x10226': 0.8 } },
        { name: 'High-End Headphone (v2)', values: { '0x10221': 180, '0x10222': 5800, '0x10223': 55, '0x10224': 80, '0x10225': 0.1, '0x10226': 0.7 } },
        { name: 'Common Headphone (v2)', values: { '0x10221': 300, '0x10222': 5600, '0x10223': 60, '0x10224': 105, '0x10225': 0.1, '0x10226': 0.5 } },
        { name: 'Low-End Headphone (v2)', values: { '0x10221': 600, '0x10222': 5400, '0x10223': 60, '0x10224': 105, '0x10225': 0.1, '0x10226': 0.2 } },
        { name: 'Common Earphone (v2)', values: { '0x10221': 100, '0x10222': 5600, '0x10223': 40, '0x10224': 80, '0x10225': 0.5, '0x10226': 0.5 } },
        { name: 'Extreme Headphone (v1)', values: { '0x10221': 1200, '0x10222': 6200, '0x10223': 40, '0x10224': 80, '0x10225': 0.0, '0x10226': 0.2 } },
        { name: 'High-End Headphone (v1)', values: { '0x10221': 1000, '0x10222': 6200, '0x10223': 40, '0x10224': 80, '0x10225': 0.0, '0x10226': 0.1 } },
        { name: 'Common Headphone (v1)', values: { '0x10221': 800, '0x10222': 6200, '0x10223': 40, '0x10224': 80, '0x10225': 0.1, '0x10226': 0.0 } },
        { name: 'Common Earphone (v1)', values: { '0x10221': 400, '0x10222': 6200, '0x10223': 40, '0x10224': 80, '0x10225': 0.1, '0x10226': 0.0 } },
      ],
    },
    {
      id: 'psycho',
      title: 'Psychoacoustic bass',
      desc: 'Adds harmonics so bass is heard on small speakers and earbuds.',
      params: [
        { id: '0x10180', type: 'b', kind: 'bool', label: 'Enable psychoacoustic bass', def: false },
        { id: '0x10181', type: 'i', kind: 'range', label: 'Cutoff', min: 60, max: 150, step: 1, def: 80, digits: 0, unit: 'Hz' },
        { id: '0x10182', type: 'f', kind: 'range', label: 'Intensity', min: 0.0, max: 1.0, step: 0.01, def: 0.5, digits: 2 },
        { id: '0x10183', type: 'i', kind: 'range', label: 'Harmonic order', min: 2, max: 5, step: 1, def: 3, digits: 0 },
        { id: '0x10184', type: 'f', kind: 'range', label: 'Original level', min: 0.0, max: 1.0, step: 0.01, def: 1.0, digits: 2 },
      ],
    },
    {
      id: 'bassmono',
      title: 'Bass mono',
      desc: 'Sums bass to mono before enhancing it.',
      params: [
        { id: '0x10170', type: 'b', kind: 'bool', label: 'Enable bass mono', def: false },
        { id: '0x10171', type: 'i', kind: 'select', label: 'Mode', def: 0, options: [[0, 'Natural Bass'], [1, 'Pure Bass+'], [2, 'Subwoofer']] },
        { id: '0x10172', type: 'i', kind: 'range', label: 'Frequency', min: 15, max: 150, step: 1, def: 60, digits: 0, unit: 'Hz' },
        { id: '0x10173', type: 'f', kind: 'range', label: 'Gain', min: 0.5, max: 10.0, step: 0.05, def: 0.5, digits: 2 },
        { id: '0x10174', type: 'b', kind: 'bool', label: 'Anti-pop', def: false },
      ],
    },
    {
      id: 'cure',
      title: 'Cure (crossfeed)',
      desc: 'Blends the channels to reduce fatigue on headphones.',
      params: [
        { id: '0x10240', type: 'b', kind: 'bool', label: 'Enable cure', def: false },
        { id: '0x10241', type: 'i', kind: 'select', label: 'Strength', def: 0, options: [[0, 'Mild'], [1, 'Medium'], [2, 'Strong']] },
      ],
    },
    {
      id: 'analogx',
      title: 'AnalogX',
      desc: 'Analog-style saturation.',
      params: [
        { id: '0x10260', type: 'b', kind: 'bool', label: 'Enable AnalogX', def: false },
        { id: '0x10261', type: 'i', kind: 'select', label: 'Mode', def: 0, options: [[0, 'Mild'], [1, 'Medium'], [2, 'Strong']] },
      ],
    },
    {
      id: 'speaker',
      title: 'Speaker correction',
      desc: 'Corrects the speaker response.',
      params: [
        { id: '0x10270', type: 'b', kind: 'bool', label: 'Enable speaker correction', def: false },
      ],
    },
  ];

  const ALL_PARAMS = GROUPS.flatMap((g) => g.params);
  const BY_ID = new Map(ALL_PARAMS.map((p) => [p.id, p]));

  const state = new Map(); // id -> number | boolean (current DSP values)
  const els = {
    sections: document.getElementById('sections'),
    status: document.getElementById('status'),
    powerBtn: document.getElementById('powerBtn'),
    statusText: document.getElementById('statusText'),
    notice: document.getElementById('notice'),
    presetName: document.getElementById('presetName'),
    presetList: document.getElementById('presetList'),
    presetSave: document.getElementById('presetSave'),
    presetImport: document.getElementById('presetImport'),
    presetFile: document.getElementById('presetFile'),
    resetAll: document.getElementById('resetAll'),
    footerInfo: document.getElementById('footerInfo'),
    toast: document.getElementById('toast'),
    accentInput: document.getElementById('accentInput'),
    accentReset: document.getElementById('accentReset'),
    settingsBtn: document.getElementById('settingsBtn'),
    settingsDialog: document.getElementById('settingsDialog'),
    heroTitle: document.getElementById('heroTitle'),
    heroDesc: document.getElementById('heroDesc'),
    activePreset: document.getElementById('activePreset'),
  };

  // ---------- Appearance ----------
  // Material is the only look. The accent is optional and lives in Settings.
  // localStorage can be blocked in some WebViews, so every access is guarded.
  const store = {
    get(key) {
      try { return localStorage.getItem(key); } catch (err) { return null; }
    },
    set(key, value) {
      try { localStorage.setItem(key, value); } catch (err) { /* not persisted */ }
    },
  };

  // Black or white text, whichever reads better on the given colour.
  function contrastOn(hex) {
    const n = parseInt(hex.slice(1), 16);
    const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    return lum > 0.6 ? '#1c1c1e' : '#ffffff';
  }


  function themeDefaultHex() {
    const probe = document.createElement('span');
    probe.style.background = 'var(--accent, var(--primary, #b9c3ff))';
    document.body.appendChild(probe);
    const rgb = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = rgb;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  const ACCENT_VARS = ['--accent', '--primary', '--on-primary', '--on-accent', '--primary-container', '--on-primary-container'];


  // Sets the accent on the root, so every theme picks it up through its own variables.
  function applyAccent(hex) {
    const root = document.documentElement.style;
    if (!/^#[0-9a-fA-F]{6}$/.test(hex || '')) {
      for (const name of ACCENT_VARS) root.removeProperty(name);
      els.accentInput.value = themeDefaultHex();
      store.set('viper.accent', '');
      return;
    }
    els.accentInput.value = hex;
    store.set('viper.accent', hex);
    root.setProperty('--accent', hex);
    root.setProperty('--primary', hex);
    root.setProperty('--on-primary', contrastOn(hex));
    root.setProperty('--on-accent', contrastOn(hex));
    for (const b of document.querySelectorAll('.swatch')) b.setAttribute('aria-pressed', String(b.dataset.hex === hex.toLowerCase()));
    root.setProperty('--primary-container', `color-mix(in srgb, ${hex} 30%, transparent)`);
    root.setProperty('--on-primary-container', 'var(--on-surface, #1c1c22)');
  }

  function restoreAppearance() {
    applyAccent(store.get('viper.accent') || '');
  }

  els.accentInput.addEventListener('input', () => applyAccent(els.accentInput.value));
  els.accentReset.addEventListener('click', () => applyAccent(''));
  // Quick accent presets. Each one is a tap; the custom picker is still below.
  const SWATCHES = [
    ['Orange', '#ff9a5c'],
    ['Blue', '#3d5afe'],
    ['Green', '#22c55e'],
    ['Purple', '#a855f7'],
    ['Pink', '#ec4899'],
    ['Teal', '#14b8a6'],
  ];
  for (const [name, hex] of SWATCHES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.style.setProperty('--swatch', hex);
    b.setAttribute('aria-label', `${name} accent`);
    b.title = name;
    b.dataset.hex = hex;
    b.addEventListener('click', () => applyAccent(hex));
    document.getElementById('swatches').append(b);
  }
  els.settingsBtn.addEventListener('click', () => {
    if (typeof els.settingsDialog.showModal === 'function') els.settingsDialog.showModal();
    else els.settingsDialog.setAttribute('open', '');
  });

  const hasKsu = () => typeof window.ksu === 'object' && window.ksu !== null && typeof window.ksu.exec === 'function';

  // ---------- Shell bridge ----------

  let callbackSeq = 0;

  const shQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

  // KernelSU delivers exec results to a named global callback.
  function runCtl(args) {
    return new Promise((resolve, reject) => {
      if (!hasKsu()) {
        reject(new Error('Preview mode: open from the KernelSU manager'));
        return;
      }
      const name = `__viperCb${++callbackSeq}`;
      const timer = setTimeout(() => {
        delete window[name];
        reject(new Error('Timed out talking to the module'));
      }, 15000);
      window[name] = (code, stdout, stderr) => {
        clearTimeout(timer);
        delete window[name];
        if (code === 0) resolve(stdout || '');
        else reject(new Error((stderr || stdout || `exit ${code}`).trim()));
      };
      const cmd = ['sh', CTL, ...args].map(shQuote).join(' ');
      try {
        window.ksu.exec(cmd, '{}', name);
      } catch (err) {
        clearTimeout(timer);
        delete window[name];
        reject(err);
      }
    });
  }

  // ---------- Feedback ----------

  let toastTimer = null;
  function toast(message, isError = false) {
    els.toast.textContent = message;
    els.toast.classList.toggle('is-error', isError);
    els.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('is-visible'), 2200);
  }

  function setStatus(kind, text) {
    els.status.classList.toggle('is-ok', kind === 'ok');
    els.status.classList.toggle('is-warn', kind === 'warn');
    els.statusText.textContent = text;
  }

  // ---------- Rendering ----------

  function fmt(value, p) {
    if (p.id === '0x10111') return `${Math.round(value * 100)}%`;
    if (p.digits === 0) return `${Math.round(value)}${p.unit ? ` ${p.unit}` : ''}`;
    return Number(value).toFixed(p.digits ?? 2) + (p.unit ? ` ${p.unit}` : '');
  }

  function fillPct(p, value) {
    return ((value - p.min) / (p.max - p.min)) * 100;
  }

  function controlFor(p) {
    const wrap = document.createElement('div');
    wrap.className = `control${p.kind === 'range' ? ' control--range' : ''}`;
    wrap.dataset.param = p.id;

    const label = document.createElement('label');
    label.className = 'control__label';
    label.textContent = p.label;
    label.htmlFor = `ctl-${p.id}`;

    if (p.kind === 'bool') {
      const sw = document.createElement('label');
      sw.className = 'switch';
      sw.htmlFor = `ctl-${p.id}`;
      sw.innerHTML = `<input type="checkbox" id="ctl-${p.id}" /><span class="switch__track" aria-hidden="true"></span>`;
      const input = sw.querySelector('input');
      input.addEventListener('change', () => {
        state.set(p.id, input.checked);
        queueWrite(p.id);
      });
      wrap.append(label, sw);
    } else if (p.kind === 'select') {
      const picker = makePicker(p.options, p.def, (val) => {
        state.set(p.id, Number(val));
        queueWrite(p.id);
      });
      picker.el.id = `ctl-${p.id}`;
      wrap.append(label, picker.el);
      wrap._picker = picker;
    } else {
      const value = document.createElement('span');
      value.className = 'control__value';
      value.dataset.for = p.id;

      const row = document.createElement('div');
      row.className = 'control__row';
      row.style.gridColumn = '1 / -1';

      const range = document.createElement('input');
      range.type = 'range';
      range.id = `ctl-${p.id}`;
      range.min = String(p.min);
      range.max = String(p.max);
      range.step = String(p.step);

      range.addEventListener('input', () => {
        const v = Number(range.value);
        state.set(p.id, v);
        paintRange(range, p, v);
        value.textContent = fmt(v, p);
        queueWrite(p.id);
      });

      row.append(range);
      wrap.append(label, value, row);
      wrap.dataset.range = '1';
      wrap._range = range;
      wrap._value = value;
    }

    if (p.hint) {
      const hint = document.createElement('p');
      hint.className = 'control__hint';
      hint.textContent = p.hint;
      wrap.append(hint);
    }
    return wrap;
  }

  function paintRange(range, p, v) {
    const pct = fillPct(p, v);
    range.style.setProperty('--fill', `${pct}%`);
    // Square the end of the bar that touches the limit, so it reads as a clean edge.
    range.classList.toggle('is-min', pct <= 0.5);
    range.classList.toggle('is-max', pct >= 99.5);
    range.value = String(v);
  }

  // ---------- Themed pickers ----------
  // Replaces native <select> elements, whose popups ignore the theme.
  // The open list grows out of its trigger and folds back into it on close.
  let openPicker = null;

  // Speed is a multiplier on duration: 1x is the base, 3x is three times slower.
  function motionMs(ms) {
    const speed = Number(store.get('viper.motion') || '1');
    return speed > 0 ? ms * speed : 0;
  }

  function closePicker() {
    const pk = openPicker;
    if (!pk) return;
    openPicker = null;
    const { backdrop, sheet, trigger } = pk;
    const duration = motionMs(240);
    if (duration === 0) {
      backdrop.remove();
      return;
    }
    const tr = trigger.getBoundingClientRect();
    const sr = sheet.getBoundingClientRect();
    const dx = tr.left + tr.width / 2 - (sr.left + sr.width / 2);
    const dy = tr.top + tr.height / 2 - (sr.top + sr.height / 2);
    const sx = tr.width / sr.width, sy = tr.height / sr.height;
    const anim = sheet.animate(
      [
        { transform: 'none', opacity: 1, borderRadius: '28px' },
        { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.3, borderRadius: '16px' },
      ],
      { duration, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' },
    );
    anim.onfinish = () => backdrop.remove();
  }

  // Returns { el, set(value) }. The trigger looks like a select; tapping it
  // opens a glass list that grows out of the trigger.
  function makePicker(options, initial, onChange) {
    let current = initial;
    const labelOf = (v) => {
      const found = options.find(([val]) => String(val) === String(v));
      return found ? found[1] : '';
    };

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'select picker-trigger';
    trigger.textContent = labelOf(current);
    trigger.setAttribute('aria-haspopup', 'listbox');

    trigger.addEventListener('click', () => {
      if (openPicker) closePicker();
      const backdrop = document.createElement('div');
      backdrop.className = 'picker-backdrop';
      const sheet = document.createElement('div');
      sheet.className = 'picker-sheet';
      sheet.setAttribute('role', 'listbox');

      for (const [val, text] of options) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'picker-item';
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(String(val) === String(current)));
        item.textContent = text;
        item.addEventListener('click', () => {
          current = val;
          trigger.textContent = text;
          onChange(val);
          closePicker();
        });
        sheet.append(item);
      }

      backdrop.append(sheet);
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closePicker();
      });
      // Inside the open Settings dialog if there is one: a modal makes the rest of the page inert.
      const host = document.querySelector('dialog[open]') || document.body;
      host.append(backdrop);
      openPicker = { backdrop, sheet, trigger };

      // Place the list beside the trigger: right-aligned under it, or above if there is no room.
      const tr = trigger.getBoundingClientRect();
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      const width = Math.min(Math.max(tr.width, 200), vw - 16);
      sheet.style.position = 'fixed';
      sheet.style.width = `${width}px`;
      sheet.style.left = `${Math.min(Math.max(tr.right - width, 8), vw - width - 8)}px`;
      const h = sheet.getBoundingClientRect().height;
      const below = tr.bottom + 6;
      sheet.style.top = `${below + h > vh - 8 ? Math.max(8, tr.top - h - 6) : below}px`;

      // Grow out of the trigger into the list.
      const sr = sheet.getBoundingClientRect();
      const duration = motionMs(280);
      if (duration > 0) {
        const dx = tr.left + tr.width / 2 - (sr.left + sr.width / 2);
        const dy = tr.top + tr.height / 2 - (sr.top + sr.height / 2);
        const sx = tr.width / sr.width, sy = tr.height / sr.height;
        sheet.animate(
          [
            { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.3, borderRadius: '16px' },
            { transform: 'none', opacity: 1, borderRadius: '28px' },
          ],
          { duration, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
        );
      }
    });

    return {
      el: trigger,
      set(v) {
        current = v;
        trigger.textContent = labelOf(v);
      },
    };
  }

  // Dropdown of device presets. Choosing one writes several parameters at once.
  function devicePresetControl(presets) {
    const wrap = document.createElement('div');
    wrap.className = 'control';

    const label = document.createElement('p');
    label.className = 'control__label';
    label.textContent = 'Device preset';

    const options = [['', 'Choose a preset…'], ...presets.map((preset, i) => [String(i), preset.name])];
    const picker = makePicker(options, '', (val) => {
      if (val === '') return;
      applyDevicePreset(presets[Number(val)]);
    });
    wrap.append(label, picker.el);
    return wrap;
  }

  function applyDevicePreset(preset) {
    for (const [id, value] of Object.entries(preset.values)) {
      state.set(id, value);
      queueWrite(id);
    }
    syncControls();
    toast(`Applied ${preset.name}`);
  }

  // ---------- Speaker card and response graph ----------

  const VOLUME_ID = '0x10111';
  const PAN_ID = '0x10112';
  let mutedFrom = null;

  function setVolume(v) {
    state.set(VOLUME_ID, v);
    queueWrite(VOLUME_ID);
    syncControls();
  }

  function toggleMute(btn) {
    if (mutedFrom === null) {
      mutedFrom = Number(state.get(VOLUME_ID) ?? 1);
      setVolume(0);
      btn.setAttribute('aria-pressed', 'true');
    } else {
      setVolume(mutedFrom);
      mutedFrom = null;
      btn.setAttribute('aria-pressed', 'false');
    }
  }

  // Briefly pans to one side, then puts the previous balance back.
  let panTimer = null;
  function speakerTest(pan) {
    const previous = Number(state.get(PAN_ID) ?? 0);
    clearTimeout(panTimer);
    state.set(PAN_ID, pan);
    queueWrite(PAN_ID);
    syncControls();
    panTimer = setTimeout(() => {
      state.set(PAN_ID, previous);
      queueWrite(PAN_ID);
      syncControls();
    }, 1200);
  }

  // Clears any running test and sets the balance back to the middle.
  function speakerCentre() {
    clearTimeout(panTimer);
    state.set(PAN_ID, 0);
    queueWrite(PAN_ID);
    syncControls();
    toast('Balance centred');
  }

  function speakerTestCard() {
    const card = document.createElement('section');
    card.className = 'card speaker-test';
    card.innerHTML = `
      <div class="card__head"><h2>Speaker test</h2><p class="card__desc">Check each speaker, then centre the balance.</p></div>
      <div class="speaker__buttons">
        <button type="button" class="pill" data-pan="-1">Left</button>
        <button type="button" class="pill pill--reset" data-centre="1" aria-label="Centre balance">C</button>
        <button type="button" class="pill" data-pan="1">Right</button>
      </div>
      <p class="control__hint">Left and Right play a short check on one speaker, then restore your balance. Centre resets the balance to the middle.</p>`;
    card.querySelectorAll('[data-pan]').forEach((b) => b.addEventListener('click', () => speakerTest(Number(b.dataset.pan))));
    card.querySelector('[data-centre]').addEventListener('click', () => speakerCentre());
    return card;
  }

  function speakerCard() {
    const card = document.createElement('section');
    card.className = 'card speaker';
    card.innerHTML = `
      <div class="card__head card__head--row">
        <div><h2>Speaker</h2><p class="card__desc">Output level, mute and a left or right channel check.</p></div>
        <span class="speaker__value"></span>
      </div>
      <div class="speaker__volume">
        <button type="button" class="icon-btn speaker__mute" aria-pressed="false" aria-label="Mute output">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" /><path d="M16 9l5 6M21 9l-5 6" /></svg>
        </button>
        <div class="speaker__slider">
          <svg class="speaker__icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" /><path d="M16 9a4 4 0 0 1 0 6" /></svg>
        </div>
      </div>
      </div>`;
    const volParam = ALL_PARAMS.find((p) => p.id === VOLUME_ID);
    const wrap = controlFor(volParam);
    wrap.querySelector('.control__label').remove();
    wrap.style.display = 'none';
    card.querySelector('.speaker__slider').append(wrap.querySelector('.control__row'));
    // The readout moves into the heading row; syncControls still updates it through wrap._value.
    card.querySelector('.speaker__value').append(wrap._value);
    const muteBtn = card.querySelector('.speaker__mute');
    muteBtn.addEventListener('click', () => toggleMute(muteBtn));
    // Keep the wrapper in the DOM so syncControls can find the volume control.
    card._volumeWrap = wrap;
    card.append(wrap);
    wrap.hidden = true;
    return card;
  }

  // Estimated shape from the current settings. It is not a measurement.
  function responseCard() {
    const card = document.createElement('section');
    card.className = 'card response';
    card.innerHTML = `
      <div class="card__head"><h2>Frequency response</h2><p class="card__desc">Estimated from the current settings, not measured.</p></div>
      <svg class="response__svg" viewBox="0 0 320 130" preserveAspectRatio="none" aria-hidden="true"></svg>
      <div class="response__axis"><span>50</span><span>100</span><span>500</span><span>1k</span><span>5k</span><span>10k</span></div>`;
    card._draw = () => {
      const W = 320, H = 130, lo = Math.log10(20), hi = Math.log10(20000);
      const xOf = (f) => ((Math.log10(f) - lo) / (hi - lo)) * W;
      const yOf = (db) => H / 2 - (db / 12) * (H / 2 - 6);
      const on = (id) => state.get(id) === true;
      const bassOn = on('0x10160'), bassF = Number(state.get('0x10162') ?? 60), bassG = Number(state.get('0x10163') ?? 0.5);
      const clarOn = on('0x10230'), clarG = Number(state.get('0x10232') ?? 0.5);
      const specOn = on('0x10190'), exc = Number(state.get('0x10192') ?? 0);
      const pts = [];
      for (let i = 0; i <= 60; i++) {
        const f = 10 ** (lo + ((hi - lo) * i) / 60);
        let db = 0;
        if (bassOn) db += Math.min(8, bassG) * Math.exp(-0.5 * ((Math.log2(f) - Math.log2(bassF)) / 1.1) ** 2);
        if (clarOn && f > 3000) db += Math.min(6, clarG * 1.2) * Math.min(1, (Math.log10(f) - Math.log10(3000)) * 3);
        if (specOn && f > 8000) db += Math.min(6, exc * 2) * Math.min(1, (Math.log10(f) - Math.log10(8000)) * 4);
        pts.push([xOf(f), yOf(db)]);
      }
      const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
      const grid = [50, 100, 500, 1000, 5000, 10000].map((f) => `<line x1="${xOf(f).toFixed(1)}" x2="${xOf(f).toFixed(1)}" y1="0" y2="${H}" class="response__grid" />`).join('');
      card.querySelector('svg').innerHTML = `${grid}<line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" class="response__grid" /><path d="${line} L${W} ${H} L0 ${H} Z" class="response__fill" /><path d="${line}" class="response__line" />`;
    };
    return card;
  }

  function renderSections() {
    els.sections.innerHTML = '';
    const responses = responseCard();
    els.sections.append(responses);
    els.sections.append(speakerCard());
    els.sections.append(speakerTestCard());
    for (const g of GROUPS) {
      const card = document.createElement('section');
      card.className = 'card';
      card.setAttribute('aria-labelledby', `h-${g.id}`);

      const head = document.createElement('div');
      head.className = 'card__head card__head--row';
      head.innerHTML = `<div><h2 id="h-${g.id}"></h2><p class="card__desc"></p></div><span class="card__switch"></span>`;
      head.querySelector('h2').textContent = g.title;
      head.querySelector('.card__desc').textContent = g.desc;
      card.append(head);

      // The group's enable switch sits in the header, like the reference layout.
      const params = g.params.filter((p) => p.id !== VOLUME_ID);
      const toggle = params.find((p) => p.kind === 'bool' && /^Enable/.test(p.label));
      if (toggle) {
        const wrap = controlFor(toggle);
        // Keep the wrapper in the DOM so syncControls can still update it.
        head.querySelector('.card__switch').append(wrap);
        wrap.querySelector('.control__label').remove();
        params.splice(params.indexOf(toggle), 1);
      }
      for (const p of params) card.append(controlFor(p));
      if (g.devicePresets) card.append(devicePresetControl(g.devicePresets));
      els.sections.append(card);
    }
    redrawResponse = responses._draw;
    responses._draw();
  }

  let redrawResponse = null;

  // Push the in-memory state into the controls.
  function syncControls() {
    for (const p of ALL_PARAMS) {
      const v = state.has(p.id) ? state.get(p.id) : p.def;
      const wrap = document.querySelector(`.control[data-param="${p.id}"]`);
      if (!wrap) continue;
      if (p.kind === 'bool') {
        wrap.querySelector('input').checked = Boolean(v);
      } else if (p.kind === 'select') {
        wrap._picker.set(v);
      } else {
        paintRange(wrap._range, p, Number(v));
        wrap._value.textContent = fmt(Number(v), p);
      }
    }
  }

  function setDefaults() {
    state.clear();
    for (const p of ALL_PARAMS) state.set(p.id, p.def);
  }

  // ---------- Writes (serialized, debounced) ----------

  const pending = new Set();
  const timers = new Map();
  let flushing = false;

  function queueWrite(id) {
    if (typeof redrawResponse === 'function') redrawResponse();
    if (!hasKsu()) return;
    pending.add(id);
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      flush();
    }, WRITE_DEBOUNCE_MS));
  }

  async function flush() {
    if (flushing) return;
    flushing = true;
    try {
      while (pending.size) {
        const id = pending.values().next().value;
        pending.delete(id);
        const p = BY_ID.get(id);
        const [param, type, value] = entryFor(p, state.get(id)).split(' ');
        await runCtl(['set', param, type, value]);
      }
    } catch (err) {
      toast(err.message, true);
    } finally {
      flushing = false;
      if (hasKsu()) refreshActive();
    }
  }

  // Encode one parameter as "<id> <type> <value>" for setmany.
  function entryFor(p, raw) {
    const value = p.type === 'b' ? (raw ? 1 : 0) : p.type === 'i' ? Math.round(Number(raw)) : Number(raw);
    return `${p.id} ${p.type} ${value}`;
  }

  // Write every parameter in one batch: one root shell, one publish.
  async function writeAll() {
    for (const id of pending) pending.delete(id);
    const blob = ALL_PARAMS.map((p) => entryFor(p, state.get(p.id))).join(';');
    await runCtl(['setmany', blob]);
  }

  // ---------- Status ----------

  function parseKV(text) {
    const out = {};
    for (const line of text.split('\n')) {
      const i = line.indexOf('=');
      if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    return out;
  }

  async function refreshStatus() {
    if (!hasKsu()) {
      setStatus('warn', 'Preview mode');
      els.footerInfo.textContent = 'Preview — open from the KernelSU manager to apply changes';
      els.notice.hidden = false;
      return;
    }
    els.notice.hidden = true;
    try {
      const kv = parseKV(await runCtl(['status']));
      setPower(kv.power !== 'off');
      if (kv.patched !== 'yes') {
        setStatus('warn', 'Driver not patched — reboot');
      } else if (kv.power === 'off') {
        setStatus('warn', 'Off');
      } else if (kv.live === 'yes') {
        setStatus('ok', 'On');
      } else {
        setStatus('warn', 'Waiting for config');
      }
      els.footerInfo.textContent = kv.log && kv.log !== 'none' ? `Last log: ${kv.log}` : 'No driver log yet — play audio to start';
    } catch (err) {
      setStatus('warn', 'Module not reachable');
      els.footerInfo.textContent = err.message;
    }
  }

  // ---------- Power ----------

  function setPower(on) {
    els.powerBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    els.heroTitle.textContent = 'Sound';
    els.heroDesc.textContent = on ? 'Processing audio. Pick a preset below.' : 'Power on to process audio.';
  }

  async function togglePower() {
    if (!hasKsu()) return;
    const next = els.powerBtn.getAttribute('aria-pressed') === 'true' ? 'off' : 'on';
    els.powerBtn.disabled = true;
    try {
      await runCtl(['power', next]);
      await refreshStatus();
    } catch (err) {
      setStatus('warn', 'Could not change power');
      els.footerInfo.textContent = err.message;
    } finally {
      els.powerBtn.disabled = false;
    }
  }

  // ---------- Load / config ----------

  async function loadCurrent() {
    setDefaults();
    if (!hasKsu()) {
      syncControls();
      return;
    }
    try {
      const text = await runCtl(['get']);
      for (const line of text.split('\n')) {
        const parts = line.trim().split(/\s+/);
        if (parts.length !== 3) continue;
        const [id, type, raw] = parts;
        const p = BY_ID.get(id.toLowerCase());
        if (!p || p.type !== type) continue;
        if (type === 'b') state.set(p.id, raw === '1');
        else if (type === 'i') state.set(p.id, parseInt(raw, 10));
        else state.set(p.id, parseFloat(raw));
      }
    } catch (err) {
      toast(err.message, true);
    }
    syncControls();
  }

  // ---------- Presets ----------

  function presetRow(name) {
    const li = document.createElement('li');
    const label = document.createElement('span');
    label.className = 'preset-name';
    label.textContent = name;

    const actions = document.createElement('div');
    actions.className = 'preset-actions';

    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'activePreset';
    radio.value = name;
    radio.className = 'preset-radio';
    radio.setAttribute('aria-label', `Use ${name}`);
    radio.checked = name === activePresetName;
    radio.addEventListener('change', () => { if (radio.checked) loadPreset(name); });

    const del = document.createElement('button');
    del.className = 'button button--small button--outlined-danger';
    del.textContent = 'Delete';
    del.addEventListener('click', () => deletePreset(name));

    const exp = document.createElement('button');
    exp.className = 'button button--small';
    exp.textContent = 'Export';
    exp.addEventListener('click', () => exportPreset(name));

    actions.append(exp, del);
    li.append(radio, label, actions);
    return li;
  }

  // Shows the active preset in the top card and ticks its radio. Null means the live config is custom.
  let activePresetName = '';
  function setActive(name) {
    activePresetName = name || '';
    els.activePreset.textContent = activePresetName ? `Active: ${activePresetName}` : 'Active: Custom (unsaved)';
    for (const r of els.presetList.querySelectorAll('input[type="radio"]')) {
      r.checked = r.value === activePresetName;
    }
  }

  async function refreshActive() {
    if (!hasKsu()) return;
    try {
      setActive((await runCtl(['preset', 'active'])).trim());
    } catch (err) {
      // Leave the last known state; the status line already reports module errors.
    }
  }

  async function refreshPresets() {
    els.presetList.innerHTML = '';
    if (!hasKsu()) {
      setActive('');
      const empty = document.createElement('li');
      empty.className = 'preset-empty';
      empty.textContent = 'Presets appear here when the module is active.';
      els.presetList.append(empty);
      return;
    }
    try {
      const names = (await runCtl(['preset', 'list'])).split('\n').map((s) => s.trim()).filter(Boolean);
      await refreshActive();
      if (!names.length) {
        const empty = document.createElement('li');
        empty.className = 'preset-empty';
        empty.textContent = 'No presets yet. Tune something and save it above.';
        els.presetList.append(empty);
        return;
      }
      for (const name of names) els.presetList.append(presetRow(name));
    } catch (err) {
      toast(err.message, true);
    }
  }

  // ViPER4Android app preset (schemaVersion 2.x JSON) to module parameter IDs.
  // Only settings the module already controls are listed. Values are copied as-is.
  const APP_PRESET_MAP = [
    ['masterLimiter.threshold', '0x10110'], ['masterLimiter.outputVolume', '0x10111'], ['masterLimiter.channelPan', '0x10112'],
    ['playbackGainControl.enable', '0x10120'], ['playbackGainControl.strength', '0x10121'], ['playbackGainControl.maxGain', '0x10122'], ['playbackGainControl.outputThreshold', '0x10123'],
    ['lufs.enable', '0x10130'], ['lufs.target', '0x10131'], ['lufs.maxGain', '0x10132'], ['lufs.speed', '0x10133'],
    ['bass.enable', '0x10160'], ['bass.mode', '0x10161'], ['bass.frequency', '0x10162'], ['bass.gain', '0x10163'], ['bass.antiPop', '0x10164'],
    ['bassMono.enable', '0x10170'], ['bassMono.mode', '0x10171'], ['bassMono.frequency', '0x10172'], ['bassMono.gain', '0x10173'], ['bassMono.antiPop', '0x10174'],
    ['psychoacousticBass.enable', '0x10180'], ['psychoacousticBass.cutoff', '0x10181'], ['psychoacousticBass.intensity', '0x10182'], ['psychoacousticBass.harmonicOrder', '0x10183'], ['psychoacousticBass.originalLevel', '0x10184'],
    ['spectrumExtension.enable', '0x10190'], ['spectrumExtension.strength', '0x10191'], ['spectrumExtension.exciter', '0x10192'],
    ['fieldSurround.enable', '0x101D0'], ['fieldSurround.widening', '0x101D1'], ['fieldSurround.midImage', '0x101D2'], ['fieldSurround.depth', '0x101D3'],
    ['diffSurround.enable', '0x101E0'], ['diffSurround.delay', '0x101E1'], ['diffSurround.reverse', '0x101E2'], ['diffSurround.wetDryMix', '0x101E3'], ['diffSurround.lpCutoff', '0x101E4'],
    ['stereoImager.enable', '0x101F0'], ['stereoImager.lowWidth', '0x101F1'], ['stereoImager.midWidth', '0x101F2'], ['stereoImager.highWidth', '0x101F3'], ['stereoImager.lowCrossover', '0x101F4'], ['stereoImager.highCrossover', '0x101F5'],
    ['headphoneSurround.enable', '0x10200'], ['headphoneSurround.quality', '0x10201'],
    ['reverb.enable', '0x10210'], ['reverb.roomSize', '0x10211'], ['reverb.width', '0x10212'], ['reverb.damp', '0x10213'], ['reverb.wet', '0x10214'], ['reverb.dry', '0x10215'],
    ['dynamicSystem.enable', '0x10220'], ['dynamicSystem.xLow', '0x10221'], ['dynamicSystem.xHigh', '0x10222'], ['dynamicSystem.yLow', '0x10223'], ['dynamicSystem.yHigh', '0x10224'], ['dynamicSystem.sideGainLow', '0x10225'], ['dynamicSystem.sideGainHigh', '0x10226'], ['dynamicSystem.strength', '0x10227'],
    ['cure.enable', '0x10240'],
    ['clarity.enable', '0x10230'], ['clarity.mode', '0x10231'], ['clarity.gain', '0x10232'],
    ['tubeSimulator.enable', '0x10250'], ['tubeSimulator.model', '0x10251'], ['tubeSimulator.drive', '0x10252'], ['tubeSimulator.mix', '0x10253'],
    ['analogX.enable', '0x10260'], ['analogX.mode', '0x10261'],
    ['speakerCorrection.enable', '0x10270'],
  ];

  // Returns the settings applied, and the app sections the module has no control for.
  function importAppPreset(json, params, setValue) {
    const get = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
    const byId = new Map(params.map((p) => [p.id, p]));
    let applied = 0;
    const mappedSections = new Set();
    for (const [path, id] of APP_PRESET_MAP) {
      const v = get(json, path);
      const p = byId.get(id);
      if (v === undefined || !p) continue;
      mappedSections.add(path.split('.')[0]);
      setValue(id, p.type === 'b' ? Boolean(v) : p.type === 'i' ? Math.round(Number(v)) : Number(v));
      applied++;
    }
    const skipped = Object.keys(json).filter((k) => k !== 'schemaVersion' && !mappedSections.has(k));
    return { applied, skipped };
  }

  async function savePreset() {
    const name = els.presetName.value.trim();
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(name)) {
      toast('Use 1–32 letters, digits, - or _', true);
      return;
    }
    try {
      await flush();
      await runCtl(['preset', 'save', name]);
      els.presetName.value = '';
      toast(`Saved “${name}”`);
      refreshPresets();
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function loadPreset(name) {
    try {
      await runCtl(['preset', 'load', name]);
      await loadCurrent();
      await refreshActive();
      toast(`Loaded “${name}”`);
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function exportPreset(name) {
    try {
      const path = await runCtl(['preset', 'export', name]);
      toast(`Exported to ${path.trim()}`);
    } catch (err) {
      toast(err.message, true);
    }
  }

  // Reads a module .conf file ("<param> <type> <value>" per line) and saves it as a preset.
  async function importConfPreset(file) {
    const name = file.name.replace(/\.conf$/i, '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 32) || 'imported';
    const entries = (await file.text())
      .split('\n')
      .map((l) => l.trim().split(/\s+/))
      .filter((p) => p.length === 3)
      .map((p) => p.join(' '));
    if (!entries.length) throw new Error('No settings found in that file');
    await runCtl(['preset', 'import', name, entries.join(';')]);
    refreshPresets();
    toast(`Imported “${name}”`);
  }

  async function deletePreset(name) {
    try {
      await runCtl(['preset', 'delete', name]);
      toast(`Deleted “${name}”`);
      refreshPresets();
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function resetAll() {
    try {
      // Write the defaults, not an empty file: the driver keeps the last
      // value it was given for any parameter that is not in the file.
      setDefaults();
      syncControls();
      await writeAll();
      toast('All effects reset to defaults');
    } catch (err) {
      toast(err.message, true);
    }
  }

  // ---------- Boot ----------

  els.presetSave.addEventListener('click', savePreset);

  // Import a preset JSON saved from the ViPER4Android app.
  els.presetImport.addEventListener('click', () => els.presetFile.click());
  els.presetFile.addEventListener('change', async () => {
    const file = els.presetFile.files[0];
    if (!file) return;
    try {
      if (/\.conf$/i.test(file.name)) {
        await importConfPreset(file);
        return;
      }
      const json = JSON.parse(await file.text());
      const { applied, skipped } = importAppPreset(json, ALL_PARAMS, (id, v) => {
        state.set(id, v);
      });
      syncControls();
      await writeAll();
      const name = file.name.replace(/\.json$/i, '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 32) || 'imported';
      await runCtl(['preset', 'save', name]);
      refreshPresets();
      toast(`Imported “${name}”: ${applied} settings. Not in this module: ${skipped.join(', ') || 'none'}`);
    } catch (err) {
      toast(err.message || 'Import failed', true);
    } finally {
      els.presetFile.value = '';
    }
  });
  els.presetName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') savePreset();
  });
  els.resetAll.addEventListener('click', resetAll);
  els.powerBtn.addEventListener('click', togglePower);

  // ---------- Motion ----------
  // Speed multiplier. Durations are divided by it, so 2x runs twice as fast.
  const MOTION_OPTIONS = [['1', '1x'], ['1.5', '1.5x'], ['2', '2x'], ['3', '3x'], ['0', 'Off']];
  function applyMotion(v) {
    const speed = Number(v);
    document.documentElement.style.setProperty('--motion', speed > 0 ? String(speed) : '1');
    document.documentElement.classList.toggle('no-motion', speed === 0);
    store.set('viper.motion', String(v));
  }
  // One button per speed, side by side, like the colour swatches.
  const motionRow = document.getElementById('motionPicker');
  motionRow.className = 'segmented motion-row';
  motionRow.setAttribute('role', 'group');
  motionRow.setAttribute('aria-label', 'Animation speed');
  const paintMotion = (v) => {
    for (const b of motionRow.querySelectorAll('button')) {
      b.setAttribute('aria-pressed', String(b.dataset.value === String(v)));
    }
  };
  for (const [value, label] of MOTION_OPTIONS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'segmented__item';
    b.dataset.value = value;
    b.textContent = label;
    b.addEventListener('click', () => {
      applyMotion(value);
      paintMotion(value);
    });
    motionRow.append(b);
  }
  applyMotion(store.get('viper.motion') || '1');
  paintMotion(store.get('viper.motion') || '1');

  // Touching or wheeling outside an open dropdown closes it first.
  const insidePicker = (target) => !!(target && target.closest && target.closest('.picker-sheet'));
  // The first touch or wheel outside an open dropdown only closes it, with its
  // normal animation. The page starts scrolling on the next gesture.
  document.addEventListener('touchstart', (ev) => {
    if (openPicker && !insidePicker(ev.target)) {
      ev.preventDefault();
      closePicker();
    }
  }, { passive: false });
  document.addEventListener('wheel', (ev) => {
    if (openPicker && !insidePicker(ev.target)) {
      ev.preventDefault();
      closePicker();
    }
  }, { passive: false });

  // Tapped tiles pop out from the finger and settle back, with a ripple from the touch point.
  const POP_SELECTOR = '.pill, .segmented__item, .swatch, .preset-list li, .picker-item, .power-btn, .icon-btn, .button, .speaker__mute';
  document.addEventListener('pointerdown', (ev) => {
    const t = ev.target.closest && ev.target.closest(POP_SELECTOR);
    if (!t || t.disabled || Number(store.get('viper.motion') || '1') === 0) return;
    const r = t.getBoundingClientRect();
    const x = ev.clientX - r.left, y = ev.clientY - r.top;
    t.style.transformOrigin = `${x}px ${y}px`;
    t.animate(
      [{ transform: 'scale(1)' }, { transform: 'scale(1.1)', offset: 0.35 }, { transform: 'scale(1)' }],
      { duration: motionMs(360), easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    );
    const ripple = document.createElement('span');
    ripple.className = 'ripple';
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;
    const cs = getComputedStyle(t);
    if (cs.position === 'static') t.style.position = 'relative';
    if (cs.overflow === 'visible') t.style.overflow = 'hidden';
    t.append(ripple);
    const fade = ripple.animate(
      [{ transform: 'translate(-50%, -50%) scale(0)', opacity: 0.45 }, { transform: 'translate(-50%, -50%) scale(1)', opacity: 0 }],
      { duration: motionMs(480), easing: 'ease-out' },
    );
    fade.onfinish = () => ripple.remove();
  });

  restoreAppearance();
  renderSections();

  // ---------- Collapsible cards ----------
  // Every card except the top one. All start collapsed. Opening one closes the others,
  // and an open card closes itself after 10 seconds with no touch inside it.
  const AUTO_CLOSE_MS = 30000;
  const collapsibles = [];

  const noCollapse = () => document.documentElement.classList.contains('no-collapse');

  // Open and close use one motion: the body's height and opacity animate together.
  function setCollapsed(card, collapsed) {
    card._head.setAttribute('aria-expanded', String(!collapsed));
    clearTimeout(card._timer);
    const body = card._body;
    if (card._anim) {
      card._anim.cancel();
      card._anim = null;
      body.style.height = '';
      body.style.overflow = '';
    }
    const isCollapsed = card.classList.contains('is-collapsed');
    const duration = motionMs(260);
    const armIfOpen = () => { if (!collapsed && !noCollapse()) armAutoClose(card); };
    if (collapsed === isCollapsed) { armIfOpen(); return; }

    if (noCollapse() || duration === 0) {
      body.style.display = '';
      card.classList.toggle('is-collapsed', collapsed);
      armIfOpen();
      return;
    }

    const easing = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
    if (collapsed) {
      const from = body.offsetHeight;
      body.style.overflow = 'hidden';
      card._anim = body.animate(
        [
          { height: `${from}px`, opacity: 1, transform: 'translateY(0)' },
          { height: '0px', opacity: 0, transform: 'translateY(-8px)' },
        ],
        { duration, easing },
      );
      card._anim.onfinish = () => {
        card._anim = null;
        body.style.height = '';
        body.style.overflow = '';
        body.style.display = 'none';
        card.classList.add('is-collapsed');
      };
    } else {
      card.classList.remove('is-collapsed');
      body.style.display = 'block';
      body.style.overflow = 'hidden';
      const to = body.firstElementChild.offsetHeight;
      card._anim = body.animate(
        [
          { height: '0px', opacity: 0, transform: 'translateY(-8px)' },
          { height: `${to}px`, opacity: 1, transform: 'translateY(0)' },
        ],
        { duration, easing },
      );
      card._anim.onfinish = () => {
        card._anim = null;
        body.style.height = '';
        body.style.overflow = '';
        body.style.display = '';
        armIfOpen();
      };
    }
  }

  function armAutoClose(card) {
    clearTimeout(card._timer);
    card._timer = setTimeout(() => setCollapsed(card, true), AUTO_CLOSE_MS);
  }

  function makeCollapsible(card) {
    const head = card.querySelector(':scope > .card__head, :scope > .card__header');
    if (!head) return;
    // Wrap everything after the header so it can animate its height.
    const collapse = document.createElement('div');
    collapse.className = 'card__collapse';
    const inner = document.createElement('div');
    inner.className = 'card__inner';
    collapse.append(inner);
    const rest = [];
    for (let n = head.nextSibling; n; n = n.nextSibling) rest.push(n);
    for (const n of rest) inner.append(n);
    card.append(collapse);
    card._body = collapse;

    card.classList.add('card-collapsible');
    card._head = head;
    head.setAttribute('role', 'button');
    head.setAttribute('tabindex', '0');
    head.setAttribute('aria-expanded', 'false');

    const toggle = () => {
      if (noCollapse()) return;
      if (card.classList.contains('is-collapsed')) {
        for (const other of collapsibles) if (other !== card) setCollapsed(other, true);
        setCollapsed(card, false);
      } else {
        setCollapsed(card, true);
      }
    };
    head.addEventListener('click', (ev) => {
      // Switches, dropdowns and inputs in the header do their own job.
      if (ev.target.closest('.switch, input, select, .select, .picker-trigger')) return;
      toggle();
    });
    head.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(); }
    });
    // Any touch or slider change inside an open card restarts its 10 seconds.
    card.addEventListener('pointerdown', () => { if (!card.classList.contains('is-collapsed')) armAutoClose(card); });
    card.addEventListener('input', () => { if (!card.classList.contains('is-collapsed')) armAutoClose(card); });
    card.addEventListener('change', () => { if (!card.classList.contains('is-collapsed')) armAutoClose(card); });
    collapsibles.push(card);
  }

  for (const c of document.querySelectorAll('.card:not(.hero)')) makeCollapsible(c);

  // Collapsing is an option in Settings. Off by default: every card stays open.
  function applyCollapse(on) {
    document.documentElement.classList.toggle('no-collapse', !on);
    store.set('viper.collapse', on ? '1' : '0');
    for (const card of collapsibles) {
      clearTimeout(card._timer);
      setCollapsed(card, on);
    }
  }
  const collapseToggle = document.getElementById('collapseToggle');
  // Folding is the default. Only an explicit '0' turns it off.
  collapseToggle.checked = store.get('viper.collapse') !== '0';
  collapseToggle.addEventListener('change', () => applyCollapse(collapseToggle.checked));
  // Start in the saved state without animating.
  document.documentElement.classList.toggle('no-collapse', !collapseToggle.checked);
  for (const card of collapsibles) card.classList.toggle('is-collapsed', collapseToggle.checked);

  // A slider only moves on a deliberate sideways drag. A tap, or a swipe that
  // goes up or down, puts its value back, so scrolling can't change audio.
  let rangeDrag = null;
  document.addEventListener('pointerdown', (ev) => {
    const el = ev.target.closest && ev.target.closest('input[type="range"]');
    if (el) rangeDrag = { el, x: ev.clientX, start: el.value, moved: false };
  }, true);
  document.addEventListener('pointermove', (ev) => {
    if (rangeDrag && Math.abs(ev.clientX - rangeDrag.x) > 8) rangeDrag.moved = true;
  }, true);
  const endRangeDrag = () => {
    if (rangeDrag && !rangeDrag.moved) {
      rangeDrag.el.value = rangeDrag.start;
      rangeDrag.el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    rangeDrag = null;
  };
  document.addEventListener('pointerup', endRangeDrag, true);
  document.addEventListener('pointercancel', endRangeDrag, true);
  setDefaults();
  syncControls();
  refreshStatus().then(loadCurrent).then(refreshPresets);
})();
