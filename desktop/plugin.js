/**
 * Value Creator Level — Hermes Desktop / Webapp plugin (the desktop half of
 * the unified package).
 *
 * Same feature set as the legacy dashboard tab (dashboard/dist/index.js):
 * the in-page Examiner interview, the 3D badge ladder, the verified 10-item
 * prescription (attempt → challenge → defend → verdict, redo), the level-up
 * exam, the Examiner's record, confetti, the ambient starfield with an FX
 * toggle, and the guarded "reset everything" action. Talks to the plugin's
 * own backend (dashboard/plugin_api.py) through ctx.rest, so the Python half
 * is shared with the dashboard tab byte for byte.
 *
 * Plain ESM, no build step: jsx()/jsxs() from react/jsx-runtime, only
 * @hermes/plugin-sdk and react* imports (the loader's allowlist).
 */
import { PALETTE_AREA, ROUTES_AREA, SIDEBAR_NAV_AREA, ConfirmDialog, host, SIDEBAR_NAV_PREFS_AREA } from '@hermes/plugin-sdk'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

const ID = 'value-creator-level'
const PATH = '/level'
const STYLE_ID = 'vcl-desktop-style'
const FX_KEY = 'effectsOff'

const LEVEL_COLORS = {
  0: ['#fbbf24', '#fef9c3'], // curious — warm lightbulb glow
  1: ['#ff6b35', '#ffd166'], // spark — ember
  2: ['#4ecdc4', '#a8e6cf'], // listener — teal
  3: ['#5b8cff', '#9d6bff'], // amplifier — signal blue/violet
  4: ['#b56bff', '#ff6bd6'], // thesis — diamond magenta
  5: ['#ffd700', '#fff3b0'] // oracle — gold
}

// ---------------------------------------------------------------------------
// Styles — the dashboard sheet re-targeted at the Desktop theme tokens
// (--ui-*). The page scrolls inside its own box (routes get a definite
// height), so the background layers are absolute to the page, not fixed.
// ---------------------------------------------------------------------------
const CSS = `
.vcl-root { position: relative; height: 100%; overflow: hidden; color: var(--ui-text-primary); }
.vcl-root::before {
  content: ""; position: absolute; inset: 0; z-index: 0; pointer-events: none;
  background:
    radial-gradient(ellipse 80% 55% at 50% -10%, color-mix(in srgb, var(--ui-accent) 13%, transparent), transparent),
    radial-gradient(ellipse 60% 45% at 85% 110%, color-mix(in srgb, var(--ui-accent) 9%, transparent), transparent);
}
.vcl-starfield { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; opacity: 0.95; z-index: 0; }
.vcl-confetti-layer { position: absolute; inset: 0; pointer-events: none; z-index: 60; overflow: hidden; }
.vcl-scroll { position: absolute; inset: 0; overflow-y: auto; z-index: 1; padding: 28px 32px 60px; }
.vcl-content { position: relative; max-width: 900px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; }
.vcl-loading { position: relative; z-index: 1; padding: 80px; text-align: center; color: var(--ui-text-tertiary); }
.vcl-topbar { position: absolute; top: 2px; right: 0; z-index: 2; display: flex; gap: 8px; }

.vcl-hero { display: flex; align-items: center; gap: 30px; padding: 14px 6px 6px; }
.vcl-title {
  font-size: 30px; font-weight: 900; letter-spacing: -0.02em; margin: 0 0 6px; color: inherit;
  background: linear-gradient(92deg, currentColor 30%, var(--ui-accent));
  -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
}
.vcl-sub { color: var(--ui-text-tertiary); font-size: 14.5px; max-width: 520px; margin-bottom: 14px; }
.vcl-hero-unranked { width: 150px; flex-shrink: 0; text-align: center; }
.vcl-hero-q {
  width: 130px; height: 130px; margin: 0 auto; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  font-size: 54px; font-weight: 900; color: var(--ui-text-tertiary);
  border: 2px dashed color-mix(in srgb, currentColor 40%, transparent);
  animation: vcl-float 5s ease-in-out infinite;
}

.vcl-badge-wrap { text-align: center; }
.vcl-badge { position: relative; margin: 0 auto; border-radius: 50%; transition: transform 0.18s ease; transform-style: preserve-3d; will-change: transform; }
.vcl-badge-hero .vcl-badge { animation: vcl-float 5s ease-in-out infinite; }
@keyframes vcl-float { 0%, 100% { translate: 0 0; } 50% { translate: 0 -9px; } }
.vcl-badge-ring {
  position: absolute; inset: 0; border-radius: 50%;
  background: conic-gradient(from 20deg, var(--c1), var(--c2), var(--c1));
  box-shadow: 0 0 26px color-mix(in srgb, var(--c1) 55%, transparent), inset 0 0 14px rgba(0, 0, 0, 0.35);
}
.vcl-badge-locked .vcl-badge-ring { background: conic-gradient(from 20deg, var(--ui-bg-quaternary), var(--ui-bg-quinary), var(--ui-bg-quaternary)); box-shadow: none; opacity: 0.6; }
.vcl-badge-face {
  position: absolute; inset: 7%; border-radius: 50%;
  background: radial-gradient(circle at 32% 28%, rgba(255, 255, 255, 0.16), transparent 55%), var(--ui-bg-card);
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
  transform: translateZ(14px);
}
.vcl-badge-lvl { font-size: 10px; font-weight: 800; letter-spacing: 0.22em; color: var(--ui-text-tertiary); }
.vcl-badge-earned .vcl-badge-lvl { color: var(--c2); }
.vcl-badge-shine {
  position: absolute; inset: 0; border-radius: 50%;
  background: linear-gradient(115deg, transparent 30%, rgba(255, 255, 255, 0.28) 48%, transparent 62%);
  background-size: 260% 100%; animation: vcl-shine 4.5s ease-in-out infinite; pointer-events: none;
}
@keyframes vcl-shine { 0%, 60% { background-position: 130% 0; } 100% { background-position: -60% 0; } }
.vcl-badge-name { margin-top: 8px; font-weight: 700; font-size: 13px; }
.vcl-dim { opacity: 0.45; }
.vcl-badge-locked { filter: saturate(0.2); }
.vcl-badge-earned { cursor: pointer; }

.vcl-advice, .vcl-refs {
  background: color-mix(in srgb, var(--ui-accent) 7%, transparent);
  border-left: 3px solid color-mix(in srgb, var(--ui-accent) 55%, transparent);
  border-radius: 8px; padding: 10px 13px; font-size: 13px; line-height: 1.5; color: inherit;
}
.vcl-advice-label { font-size: 11px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ui-accent); margin-bottom: 4px; }
.vcl-refs { background: color-mix(in srgb, var(--ui-blue) 7%, transparent); border-left-color: color-mix(in srgb, var(--ui-blue) 55%, transparent); }
.vcl-refs .vcl-advice-label { color: var(--ui-blue); }
.vcl-ref-row { padding: 1px 0; }
.vcl-ref-link { display: block; color: var(--ui-blue); text-decoration: none; cursor: pointer; }
.vcl-ref-link:hover { text-decoration: underline; }

.vcl-card {
  background: color-mix(in srgb, var(--ui-bg-card) 78%, transparent);
  backdrop-filter: blur(10px);
  border: 1px solid color-mix(in srgb, var(--ui-stroke-secondary) 70%, transparent);
  border-radius: 16px; padding: 20px 22px;
}
.vcl-section-title { font-size: 15px; font-weight: 800; margin-bottom: 14px; display: flex; align-items: center; gap: 10px; }
.vcl-count { font-size: 12px; font-weight: 700; padding: 2px 10px; border-radius: 999px; background: color-mix(in srgb, var(--ui-accent) 22%, transparent); color: var(--ui-accent); }

.vcl-ladder { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 6px 2px 2px; }
.vcl-next-up { margin-top: 16px; font-size: 13px; color: var(--ui-text-tertiary); border-top: 1px solid color-mix(in srgb, var(--ui-stroke-secondary) 60%, transparent); padding-top: 12px; }

.vcl-exam { border-color: color-mix(in srgb, var(--ui-purple) 45%, transparent); }
.vcl-exam-head { display: flex; justify-content: space-between; margin-bottom: 10px; }
.vcl-exam-title { font-weight: 800; }
.vcl-exam-progress { font-size: 12px; color: var(--ui-text-tertiary); }
.vcl-exam-log { max-height: 380px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding: 4px 2px 10px; }
.vcl-msg { max-width: 82%; padding: 10px 14px; border-radius: 14px; font-size: 14px; line-height: 1.45; white-space: pre-wrap; }
.vcl-msg-exam { align-self: flex-start; background: color-mix(in srgb, var(--ui-purple) 16%, var(--ui-bg-card)); border: 1px solid color-mix(in srgb, var(--ui-purple) 30%, transparent); border-bottom-left-radius: 4px; }
.vcl-msg-user { align-self: flex-end; background: color-mix(in srgb, var(--ui-accent) 18%, var(--ui-bg-card)); border: 1px solid color-mix(in srgb, var(--ui-accent) 30%, transparent); border-bottom-right-radius: 4px; }
.vcl-thinking span { animation: vcl-blink 1.2s infinite; display: inline-block; margin-right: 3px; }
.vcl-thinking span:nth-child(2) { animation-delay: 0.2s; }
.vcl-thinking span:nth-child(3) { animation-delay: 0.4s; }
@keyframes vcl-blink { 0%, 100% { opacity: 0.25; } 50% { opacity: 1; } }
.vcl-exam-input { display: flex; gap: 10px; align-items: flex-end; }

.vcl-textarea {
  flex: 1; width: 100%; background: var(--ui-bg-input); color: inherit;
  border: 1px solid var(--ui-stroke-secondary); border-radius: 10px; padding: 10px 12px;
  font-size: 14px; font-family: inherit; resize: vertical;
}
.vcl-textarea:focus { outline: none; border-color: var(--ui-accent); }
.vcl-btn {
  border: 1px solid var(--ui-stroke-secondary); background: var(--ui-bg-card); color: inherit;
  border-radius: 10px; padding: 9px 16px; font-size: 13.5px; font-weight: 700; cursor: pointer;
  font-family: inherit; transition: transform 0.12s ease, box-shadow 0.12s ease;
}
.vcl-btn:hover:not(:disabled) { transform: translateY(-1px); }
.vcl-btn:disabled { opacity: 0.5; cursor: default; }
.vcl-btn-primary { background: linear-gradient(120deg, var(--ui-accent), var(--ui-blue)); border: none; color: #fff; }
.vcl-btn-primary:hover:not(:disabled) { box-shadow: 0 4px 18px color-mix(in srgb, var(--ui-blue) 40%, transparent); }
.vcl-btn-gold { background: linear-gradient(120deg, #b8860b, #ffd700); border: none; color: #1a1200; }
.vcl-btn-gold:hover:not(:disabled) { box-shadow: 0 4px 18px rgba(255, 215, 0, 0.45); }
.vcl-btn-big { padding: 12px 22px; font-size: 15px; }
.vcl-hint { font-size: 12.5px; color: var(--ui-text-tertiary); margin: 8px 0; }
.vcl-maxed { font-size: 14px; font-weight: 700; }
.vcl-error { background: color-mix(in srgb, var(--ui-red) 14%, transparent); border: 1px solid color-mix(in srgb, var(--ui-red) 40%, transparent); color: var(--ui-red); border-radius: 10px; padding: 10px 14px; font-size: 13px; }

.vcl-chip {
  padding: 5px 12px; font-size: 11.5px; font-weight: 700; letter-spacing: 0.04em;
  background: transparent; border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
  color: var(--ui-text-tertiary); opacity: 0.75; border-radius: 10px; cursor: pointer; font-family: inherit;
}
.vcl-chip:hover:not(:disabled) { opacity: 1; }
.vcl-chip:disabled { opacity: 0.4; cursor: default; }
.vcl-chip-off { text-decoration: line-through; opacity: 0.4; }
.vcl-reset-btn:hover:not(:disabled) { color: var(--ui-red); border-color: color-mix(in srgb, var(--ui-red) 55%, transparent); }

.vcl-verdict-banner { border-color: color-mix(in srgb, #ffd700 50%, transparent); }
.vcl-verdict-title { font-size: 17px; font-weight: 900; margin-bottom: 6px; }
.vcl-verdict-body { font-size: 14px; margin-bottom: 8px; }
.vcl-verdict-list { font-size: 13px; color: var(--ui-text-tertiary); margin-top: 4px; }

.vcl-progress10 { display: flex; align-items: center; gap: 5px; margin-bottom: 8px; }
.vcl-progress-seg {
  flex: 1; height: 18px; border-radius: 6px;
  background: color-mix(in srgb, var(--ui-stroke-secondary) 45%, transparent);
  border: 1px solid color-mix(in srgb, var(--ui-stroke-secondary) 70%, transparent);
  display: flex; align-items: center; justify-content: center;
  font-size: 10px; font-weight: 700; color: var(--ui-text-tertiary); transition: all 0.4s ease;
}
.vcl-progress-seg-on { background: linear-gradient(120deg, var(--ui-accent), var(--ui-blue)); border-color: transparent; box-shadow: 0 0 8px color-mix(in srgb, var(--ui-accent) 50%, transparent); }
.vcl-progress-num { flex-shrink: 0; margin-left: 4px; font-size: 13px; font-weight: 900; color: var(--ui-accent); }
.vcl-check-item { border-top: 1px solid color-mix(in srgb, var(--ui-stroke-secondary) 55%, transparent); padding: 10px 2px; }
.vcl-check-row { display: flex; gap: 12px; align-items: flex-start; cursor: pointer; }
.vcl-check-done .vcl-check-row { cursor: default; }
.vcl-checkbox {
  width: 22px; height: 22px; flex-shrink: 0; margin-top: 1px; border-radius: 7px;
  border: 2px solid var(--ui-stroke-primary); display: flex; align-items: center; justify-content: center;
  font-size: 14px; font-weight: 900; transition: all 0.25s ease;
}
.vcl-checkbox-on { background: linear-gradient(120deg, var(--ui-accent), var(--ui-blue)); border-color: transparent; color: #fff; box-shadow: 0 0 12px color-mix(in srgb, var(--ui-accent) 50%, transparent); }
.vcl-check-text { flex: 1; font-size: 14px; }
.vcl-check-done .vcl-check-text { opacity: 0.65; }
.vcl-check-proof { font-size: 12px; color: var(--ui-text-tertiary); margin-top: 2px; }
.vcl-check-attempts { font-size: 11.5px; color: var(--ui-orange); margin-top: 2px; }
.vcl-check-caret { color: var(--ui-text-tertiary); }
.vcl-redo-btn {
  flex-shrink: 0; border: 1px solid color-mix(in srgb, var(--ui-stroke-primary) 80%, transparent);
  background: transparent; color: var(--ui-text-tertiary); border-radius: 8px; padding: 3px 10px;
  font-size: 11.5px; font-weight: 700; cursor: pointer; font-family: inherit;
}
.vcl-redo-btn:hover { color: var(--ui-orange); border-color: var(--ui-orange); }
.vcl-check-body { margin: 10px 0 4px 34px; display: flex; flex-direction: column; gap: 8px; }
.vcl-challenge { background: color-mix(in srgb, var(--ui-purple) 14%, transparent); border-left: 3px solid var(--ui-purple); border-radius: 8px; padding: 9px 12px; font-size: 13.5px; }
.vcl-item-verdict { margin: 8px 0 2px 34px; font-size: 13px; border-radius: 8px; padding: 8px 12px; }
.vcl-verdict-pass { background: color-mix(in srgb, var(--ui-green) 14%, transparent); }
.vcl-verdict-fail { background: color-mix(in srgb, var(--ui-red) 12%, transparent); animation: vcl-shake 0.4s; }
@keyframes vcl-shake { 0%, 100% { translate: 0; } 25% { translate: -5px; } 75% { translate: 5px; } }

.vcl-history-row { display: flex; gap: 12px; font-size: 13px; padding: 7px 0; border-top: 1px solid color-mix(in srgb, var(--ui-stroke-secondary) 45%, transparent); color: var(--ui-text-tertiary); }
.vcl-history-lvl { font-weight: 800; flex-shrink: 0; }

.vcl-confetti { position: absolute; bottom: 30%; width: 9px; height: 14px; border-radius: 2px; animation: vcl-confetti-fly 3.2s cubic-bezier(0.15, 0.6, 0.4, 1) forwards; opacity: 0; }
@keyframes vcl-confetti-fly { 0% { opacity: 1; transform: translate(0, 0) rotate(0); } 100% { opacity: 0; transform: translate(var(--dx), var(--dy)) rotate(var(--rot)); } }

@media (max-width: 720px) { .vcl-hero { flex-direction: column; text-align: center; } .vcl-ladder { justify-content: center; } }

.vcl-exam-icon {
  display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px; border-radius: 50%;
  background: #f2ecdf; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.15); font-size: 21px; line-height: 1;
  vertical-align: -9px; margin-right: 4px;
}
.vcl-exam-icon-sm { width: 24px; height: 24px; font-size: 15px; vertical-align: -6px; }
`

// ---------------------------------------------------------------------------
// Theme probing for the canvas (modern color syntax → rgb via a 1px canvas)
// ---------------------------------------------------------------------------
let themeProbeCanvas = null
function parseCssColor(col, fallback) {
  if (!themeProbeCanvas) {
    themeProbeCanvas = document.createElement('canvas')
    themeProbeCanvas.width = themeProbeCanvas.height = 1
  }
  const x = themeProbeCanvas.getContext('2d', { willReadFrequently: true })
  x.fillStyle = fallback
  x.fillStyle = col
  x.clearRect(0, 0, 1, 1)
  x.fillRect(0, 0, 1, 1)
  const d = x.getImageData(0, 0, 1, 1).data
  return { r: d[0], g: d[1], b: d[2] }
}
function resolveThemeRgb(el, varName, fallback) {
  const probe = document.createElement('span')
  probe.style.color = `var(${varName}, ${fallback})`
  probe.style.display = 'none'
  ;(el || document.body).appendChild(probe)
  const col = getComputedStyle(probe).color
  probe.remove()
  return parseCssColor(col, fallback)
}

// ---------------------------------------------------------------------------
// Ambient starfield — drifting, twinkling dust in three parallax depths plus
// a soft theme-tinted light on a slow Lissajous path. Sized to its container
// (a ResizeObserver, since the page box resizes with the layout).
// ---------------------------------------------------------------------------
function Starfield({ effectsOff }) {
  const ref = useRef(null)
  const offRef = useRef(effectsOff)
  offRef.current = effectsOff

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const root = canvas.parentElement
    const ctx2d = canvas.getContext('2d')
    const stars = []
    const N = 140
    const pointer = { x: 0, y: 0 }
    const eased = { x: 0, y: 0 }
    let raf = 0
    let running = true
    let dpr = window.devicePixelRatio || 1
    let theme = { r: 20, g: 184, b: 166 }
    let fore = { r: 230, g: 230, b: 240 }
    let lightTheme = false
    let moteBase = 255

    function refreshPalette() {
      theme = resolveThemeRgb(root, '--ui-accent', '#14b8a6')
      fore = parseCssColor(getComputedStyle(root).color, '#e6e6f0')
      const card = resolveThemeRgb(root, '--ui-bg-card', '#16162a')
      const lum = 0.2126 * card.r + 0.7152 * card.g + 0.0722 * card.b
      lightTheme = lum > 140
      moteBase = lightTheme ? 0 : 255
    }
    const mo = new MutationObserver(refreshPalette)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })
    const poll = window.setInterval(refreshPalette, 3000)

    function resize() {
      dpr = window.devicePixelRatio || 1
      const r = root.getBoundingClientRect()
      canvas.width = Math.max(1, Math.round(r.width * dpr))
      canvas.height = Math.max(1, Math.round(r.height * dpr))
    }
    const ro = new ResizeObserver(resize)
    ro.observe(root)

    for (let i = 0; i < N; i++) {
      stars.push({
        x: Math.random(), y: Math.random(),
        depth: 0.35 + Math.random() * 0.65,
        phase: Math.random() * Math.PI * 2,
        twinkle: 0.4 + Math.random() * 0.8,
        themed: Math.random() < 0.45
      })
    }

    function frame(t) {
      if (!running) return
      const w = canvas.width, hgt = canvas.height
      if (offRef.current) {
        ctx2d.clearRect(0, 0, w, hgt)
        raf = requestAnimationFrame(frame)
        return
      }
      eased.x += (pointer.x - eased.x) * 0.03
      eased.y += (pointer.y - eased.y) * 0.03
      ctx2d.clearRect(0, 0, w, hgt)

      const lx = (0.5 + 0.34 * Math.sin(t * 0.000041)) * w
      const ly = (0.42 + 0.3 * Math.sin(t * 0.000029 + 1.7)) * hgt
      const lr = Math.max(w, hgt) * 0.42
      const glow = ctx2d.createRadialGradient(lx, ly, 0, lx, ly, lr)
      glow.addColorStop(0, `rgba(${theme.r},${theme.g},${theme.b},0.34)`)
      glow.addColorStop(0.55, `rgba(${theme.r},${theme.g},${theme.b},0.13)`)
      glow.addColorStop(1, `rgba(${theme.r},${theme.g},${theme.b},0)`)
      ctx2d.fillStyle = glow
      ctx2d.fillRect(0, 0, w, hgt)

      const l2x = (0.5 - 0.38 * Math.sin(t * 0.000033 + 0.6)) * w
      const l2y = (0.55 + 0.28 * Math.cos(t * 0.000047)) * hgt
      const g2 = ctx2d.createRadialGradient(l2x, l2y, 0, l2x, l2y, lr * 0.7)
      g2.addColorStop(0, `rgba(${fore.r},${fore.g},${fore.b},${lightTheme ? 0.09 : 0.13})`)
      g2.addColorStop(1, `rgba(${fore.r},${fore.g},${fore.b},0)`)
      ctx2d.fillStyle = g2
      ctx2d.fillRect(0, 0, w, hgt)

      for (let i = 0; i < N; i++) {
        const s = stars[i]
        s.x += 0.000012 * (0.3 + s.depth)
        s.y -= 0.0000048 * (0.3 + s.depth)
        if (s.x > 1.02) s.x = -0.02
        if (s.y < -0.02) s.y = 1.02
        const px = (s.x + eased.x * 0.012 * s.depth) * w
        const py = (s.y + eased.y * 0.012 * s.depth) * hgt
        const a = (0.1 + 0.16 * s.depth) * (0.7 + 0.3 * Math.sin(t * 0.00045 * s.twinkle + s.phase))
        const base = s.themed ? theme : fore
        const cr = Math.round(base.r * 0.45 + moteBase * 0.55)
        const cg = Math.round(base.g * 0.45 + moteBase * 0.55)
        const cb = Math.round(base.b * 0.45 + moteBase * 0.55)
        ctx2d.beginPath()
        ctx2d.fillStyle = `rgba(${cr},${cg},${cb},${a})`
        ctx2d.arc(px, py, (0.5 + s.depth * 0.9) * dpr, 0, Math.PI * 2)
        ctx2d.fill()
      }
      raf = requestAnimationFrame(frame)
    }
    function onMove(e) {
      const r = root.getBoundingClientRect()
      pointer.x = ((e.clientX - r.left) / Math.max(1, r.width) - 0.5) * 2
      pointer.y = ((e.clientY - r.top) / Math.max(1, r.height) - 0.5) * 2
    }
    refreshPalette()
    resize()
    root.addEventListener('mousemove', onMove)
    raf = requestAnimationFrame(frame)
    return () => {
      running = false
      cancelAnimationFrame(raf)
      window.clearInterval(poll)
      mo.disconnect()
      ro.disconnect()
      root.removeEventListener('mousemove', onMove)
    }
  }, [])

  return jsx('canvas', { ref, className: 'vcl-starfield', style: { display: effectsOff ? 'none' : '' } })
}

// ---------------------------------------------------------------------------
// Confetti burst (level-up celebration)
// ---------------------------------------------------------------------------
function burstConfetti(container) {
  if (!container) return
  const colors = ['#ffd700', '#ff6b35', '#4ecdc4', '#5b8cff', '#b56bff', '#ff6bd6']
  for (let i = 0; i < 80; i++) {
    const p = document.createElement('div')
    p.className = 'vcl-confetti'
    p.style.background = colors[i % colors.length]
    p.style.left = 50 + (Math.random() - 0.5) * 30 + '%'
    p.style.setProperty('--dx', (Math.random() - 0.5) * 90 + 'vw')
    p.style.setProperty('--dy', -(20 + Math.random() * 60) + 'vh')
    p.style.setProperty('--rot', Math.random() * 1080 + 'deg')
    p.style.animationDelay = Math.random() * 0.3 + 's'
    container.appendChild(p)
    window.setTimeout(() => p.remove(), 3800)
  }
}

// ---------------------------------------------------------------------------
// 3D badge medallion — CSS perspective tilt following the pointer.
// ---------------------------------------------------------------------------
function Badge({ levelInfo: lv, earned, size = 130, hero, onCelebrate }) {
  const ref = useRef(null)
  const colors = LEVEL_COLORS[lv.level] || ['#888', '#bbb']

  function onMove(e) {
    const el = ref.current
    if (!el || !earned) return
    const r = el.getBoundingClientRect()
    const x = (e.clientX - r.left) / r.width - 0.5
    const y = (e.clientY - r.top) / r.height - 0.5
    el.style.transform = `perspective(600px) rotateY(${x * 34}deg) rotateX(${-y * 34}deg) scale(1.06)`
  }
  function onLeave() {
    const el = ref.current
    if (el) el.style.transform = ''
  }
  function onClick() {
    if (earned && onCelebrate) onCelebrate()
  }

  return jsxs('div', {
    className: 'vcl-badge-wrap' + (hero ? ' vcl-badge-hero' : ''),
    title: earned ? `${lv.name} — ${lv.tagline}` : `Locked — reach level ${lv.level}`,
    children: [
      jsxs('div', {
        ref,
        className: 'vcl-badge' + (earned ? ' vcl-badge-earned' : ' vcl-badge-locked'),
        style: { width: size + 'px', height: size + 'px', '--c1': colors[0], '--c2': colors[1] },
        onMouseMove: onMove,
        onMouseLeave: onLeave,
        onClick,
        children: [
          jsx('div', { className: 'vcl-badge-ring' }),
          jsxs('div', {
            className: 'vcl-badge-face',
            children: [
              jsx('div', { className: 'vcl-badge-emoji', style: { fontSize: size * 0.34 + 'px' }, children: earned ? lv.emoji : '🔒' }),
              jsx('div', { className: 'vcl-badge-lvl', children: 'LVL ' + lv.level })
            ]
          }),
          earned ? jsx('div', { className: 'vcl-badge-shine' }) : null
        ]
      }),
      jsx('div', { className: 'vcl-badge-name' + (earned ? '' : ' vcl-dim'), children: lv.name })
    ]
  })
}

// ---------------------------------------------------------------------------
// Examiner chat panel (placement + level-up exams)
// ---------------------------------------------------------------------------
function ExaminerPanel({ assessment, busy, onAnswer }) {
  const [draft, setDraft] = useState('')
  const endRef = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => {
    if (endRef.current) endRef.current.scrollIntoView({ behavior: 'smooth' })
    if (!busy && inputRef.current) inputRef.current.focus()
  }, [assessment && assessment.messages.length, busy])

  function send() {
    const t = draft.trim()
    if (!t || busy) return
    setDraft('')
    onAnswer(t)
  }

  const nAnswers = assessment ? assessment.messages.filter((m) => m.role === 'builder').length : 0

  return jsxs('div', {
    className: 'vcl-card vcl-exam',
    children: [
      jsxs('div', {
        className: 'vcl-exam-head',
        children: [
          jsx('span', {
            className: 'vcl-exam-title',
            children: assessment && assessment.mode === 'levelup'
              ? jsxs(Fragment, { children: [jsx('span', { className: 'vcl-exam-icon', children: '⚔️' }), ' Level-Up Exam — Level ' + assessment.targetLevel] })
              : jsxs(Fragment, { children: [jsx('span', { className: 'vcl-exam-icon', children: '🔍' }), ' The Examiner'] })
          }),
          jsx('span', { className: 'vcl-exam-progress', children: nAnswers > 0 ? 'Round ' + nAnswers : '' })
        ]
      }),
      jsxs('div', {
        className: 'vcl-exam-log',
        children: [
          ...assessment.messages.map((m, i) =>
            jsx('div', { className: 'vcl-msg ' + (m.role === 'examiner' ? 'vcl-msg-exam' : 'vcl-msg-user'), children: m.text }, i)
          ),
          busy
            ? jsxs('div', { className: 'vcl-msg vcl-msg-exam vcl-thinking', children: [jsx('span', { children: '●' }), jsx('span', { children: '●' }), jsx('span', { children: '●' })] })
            : null,
          jsx('div', { ref: endRef })
        ]
      }),
      jsxs('div', {
        className: 'vcl-exam-input',
        children: [
          jsx('textarea', {
            ref: inputRef,
            className: 'vcl-textarea',
            placeholder: 'Answer honestly — the Examiner smells bluff… (Enter sends, Shift+Enter for a new line)',
            value: draft,
            rows: 3,
            disabled: busy,
            onChange: (e) => setDraft(e.target.value),
            onKeyDown: (e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
            }
          }),
          jsx('button', { type: 'button', className: 'vcl-btn vcl-btn-primary', onClick: send, disabled: busy || !draft.trim(), children: busy ? '…' : 'Answer' })
        ]
      })
    ]
  })
}

// ---------------------------------------------------------------------------
// Checklist item with attempt → challenge → defend flow
// ---------------------------------------------------------------------------
function ChecklistItem({ item, busy: busyId, lastVerdict, onAttempt, onDefend, onRedo, openExternal }) {
  const busy = busyId === item.id
  const [open, setOpen] = useState(false)
  const [ev, setEv] = useState('')
  const [ans, setAns] = useState('')
  const done = item.status === 'done'
  const challenged = item.status === 'challenged'

  return jsxs('div', {
    className: 'vcl-check-item' + (done ? ' vcl-check-done' : ''),
    children: [
      jsxs('div', {
        className: 'vcl-check-row',
        onClick: () => { if (!done) setOpen(!open) },
        children: [
          jsx('span', { className: 'vcl-checkbox' + (done ? ' vcl-checkbox-on' : ''), children: done ? '✓' : '' }),
          jsxs('div', {
            className: 'vcl-check-text',
            children: [
              jsx('div', { children: item.text }),
              jsx('div', { className: 'vcl-check-proof', children: 'Proof: ' + item.proof }),
              item.attempts > 1 && !done ? jsx('div', { className: 'vcl-check-attempts', children: 'Attempts: ' + item.attempts }) : null
            ]
          }),
          done
            ? jsx('button', {
                type: 'button',
                className: 'vcl-redo-btn',
                title: "Remove the check mark and redo this step (you'll be grilled again)",
                onClick: (e) => { e.stopPropagation(); onRedo(item.id) },
                children: '↺ Redo'
              })
            : jsx('span', { className: 'vcl-check-caret', children: open ? '▾' : '▸' })
        ]
      }),
      !done && open
        ? jsxs('div', {
            className: 'vcl-check-body',
            children: [
              item.advice
                ? jsxs('div', { className: 'vcl-advice', children: [jsx('div', { className: 'vcl-advice-label', children: '💡 How to do it' }), jsx('div', { children: item.advice })] })
                : null,
              item.references && item.references.length
                ? jsxs('div', {
                    className: 'vcl-refs',
                    children: [
                      jsx('div', { className: 'vcl-advice-label', children: '📚 Where to learn' }),
                      ...item.references.map((r, i) => {
                        // The examiner names resources but never emits URLs (they would be
                        // hallucinated) — link each to a web search on the resource name.
                        const name = r.split(/\s+[—–-]\s+/)[0] || r
                        const url = 'https://www.google.com/search?q=' + encodeURIComponent(name)
                        return jsx('a', {
                          className: 'vcl-ref-row vcl-ref-link',
                          href: url,
                          target: '_blank',
                          rel: 'noreferrer',
                          title: 'Search: ' + name,
                          onClick: (e) => { e.preventDefault(); openExternal(url) },
                          children: '• ' + r + ' ↗'
                        }, i)
                      })
                    ]
                  })
                : null,
              challenged
                ? jsxs('div', {
                    children: [
                      jsxs('div', { className: 'vcl-challenge', children: [jsx('span', { className: 'vcl-exam-icon vcl-exam-icon-sm', children: '🔍' }), ' ' + item.challenge] }),
                      jsx('textarea', { className: 'vcl-textarea', rows: 2, placeholder: 'Defend it — specifics only…', value: ans, disabled: busy, onChange: (e) => setAns(e.target.value) }),
                      jsx('button', {
                        type: 'button',
                        className: 'vcl-btn vcl-btn-primary',
                        disabled: busy || !ans.trim(),
                        onClick: () => { onDefend(item.id, ans.trim()); setAns('') },
                        children: busy ? 'Judging…' : 'Submit defense'
                      })
                    ]
                  })
                : jsxs('div', {
                    children: [
                      jsx('textarea', { className: 'vcl-textarea', rows: 2, placeholder: 'What did you actually do? Evidence, not intentions…', value: ev, disabled: busy, onChange: (e) => setEv(e.target.value) }),
                      jsx('button', {
                        type: 'button',
                        className: 'vcl-btn',
                        disabled: busy || !ev.trim(),
                        onClick: () => onAttempt(item.id, ev.trim()),
                        children: busy ? 'Summoning Examiner…' : 'I did this ✋'
                      })
                    ]
                  })
            ]
          })
        : null,
      lastVerdict && lastVerdict.itemId === item.id
        ? jsx('div', {
            className: 'vcl-item-verdict ' + (lastVerdict.passed ? 'vcl-verdict-pass' : 'vcl-verdict-fail'),
            children: (lastVerdict.passed ? '✅ ' : '❌ ') + lastVerdict.rationale
          })
        : null
    ]
  })
}

function Ladder({ levels, assessed, level, onCelebrate }) {
  return jsx('div', {
    className: 'vcl-ladder',
    children: levels.map((lv) => jsx(Badge, { levelInfo: lv, earned: !!assessed && level >= lv.level, size: 92, onCelebrate }, lv.level))
  })
}

function Thinking() {
  return jsxs('span', { className: 'vcl-thinking', children: [jsx('span', { children: '●' }), jsx('span', { children: '●' }), jsx('span', { children: '●' })] })
}

function errText(e) {
  return String((e && e.message) || e)
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
function LevelPage({ ctx }) {
  const [st, setSt] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [itemBusy, setItemBusy] = useState(null)
  const [verdict, setVerdict] = useState(null)
  const [itemVerdict, setItemVerdict] = useState(null)
  const [resetOpen, setResetOpen] = useState(false)
  const [effectsOff, setEffectsOff] = useState(() => !!ctx.storage.get(FX_KEY, false))
  const confettiRef = useRef(null)
  const stRef = useRef(null)
  stRef.current = st

  const api = useCallback((path) => ctx.rest(path), [ctx])
  // The Examiner's turns are LLM calls; the host's 30 s REST default would cut them off.
  const post = useCallback((path, body) => ctx.rest(path, { method: 'POST', body: body || {}, timeoutMs: 300000 }), [ctx])
  const openExternal = useCallback((url) => {
    const p = ctx.os && typeof ctx.os.openExternal === 'function' ? ctx.os.openExternal(url) : Promise.resolve(false)
    Promise.resolve(p).then((ok) => { if (!ok) window.open(url, '_blank', 'noopener,noreferrer') }).catch(() => window.open(url, '_blank', 'noopener,noreferrer'))
  }, [ctx])

  const celebrate = useCallback(() => burstConfetti(confettiRef.current), [])

  const refresh = useCallback(
    () => api('/state').then((d) => { setSt(d); setError(null) }).catch((e) => setError(errText(e))),
    [api]
  )
  useEffect(() => { refresh() }, [refresh])
  useEffect(() => {
    if (!st || !st.checklistGenerating) return
    // Interval, not a one-shot: the deps don't change between polls while
    // generation runs, so a timeout would fire once and never re-arm.
    const iv = window.setInterval(refresh, 4000)
    return () => window.clearInterval(iv)
  }, [st && st.checklistGenerating, refresh])

  function toggleFx() {
    const next = !effectsOff
    setEffectsOff(next)
    ctx.storage.set(FX_KEY, next)
  }

  function startAssessment(mode) {
    setBusy(true); setVerdict(null)
    post('/assess/start', { mode })
      .then(() => refresh())
      .catch((e) => setError(errText(e)))
      .then(() => setBusy(false))
  }

  function answer(text) {
    setBusy(true)
    post('/assess/answer', { text })
      .then((r) => {
        if (r && r.action === 'verdict') {
          setVerdict(r.verdict)
          // Every placement verdict and every passed level-up celebrates;
          // only a failed level-up stays quiet.
          const prev = stRef.current
          const doCelebrate = r.verdict.mode !== 'levelup' || (r.state && prev && r.state.level > prev.level)
          if (doCelebrate) burstConfetti(confettiRef.current)
        }
        return refresh()
      })
      .catch((e) => setError(errText(e)))
      .then(() => setBusy(false))
  }

  function attempt(itemId, evidence) {
    setItemBusy(itemId); setItemVerdict(null)
    post('/checklist/attempt', { itemId, evidence })
      .then(() => refresh())
      .catch((e) => setError(errText(e)))
      .then(() => setItemBusy(null))
  }

  function redoItem(itemId) {
    setItemBusy(itemId); setItemVerdict(null)
    post('/checklist/redo', { itemId })
      .then(() => refresh())
      .catch((e) => setError(errText(e)))
      .then(() => setItemBusy(null))
  }

  function defend(itemId, answerText) {
    setItemBusy(itemId)
    post('/checklist/defend', { itemId, answer: answerText })
      .then((r) => {
        if (r) {
          setItemVerdict({ itemId, passed: r.passed, rationale: r.rationale })
          if (r.passed) burstConfetti(confettiRef.current)
        }
        return refresh()
      })
      .catch((e) => setError(errText(e)))
      .then(() => setItemBusy(null))
  }

  // ConfirmDialog keeps itself open and shows the thrown message inline.
  async function resetAll() {
    setBusy(true)
    try {
      await post('/reset-all', {})
      setVerdict(null); setItemVerdict(null)
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  const shell = (children) =>
    jsxs('div', {
      className: 'vcl-root',
      'data-testid': 'vcl-page',
      children: [
        jsx(Starfield, { effectsOff }),
        jsx('div', { ref: confettiRef, className: 'vcl-confetti-layer' }),
        jsx('div', { className: 'vcl-scroll', children: jsx('div', { className: 'vcl-content', children }) })
      ]
    })

  if (!st) {
    return shell(jsx('div', { className: 'vcl-loading', children: error ? 'Error: ' + error : 'Loading…' }))
  }

  const assessed = !!st.assessed
  const current = assessed ? st.levels[st.level] : null
  const next = st.level < 5 ? st.levels[st.level + 1] : null
  const assessing = !!st.assessment
  const doneCount = st.checklist ? st.checklist.items.filter((i) => i.status === 'done').length : 0
  const last = (st.history || [])[(st.history || []).length - 1]

  return shell([
    // ---- top-right chips: FX toggle, reset (only when there is something to lose) ----
    jsxs('div', {
      className: 'vcl-topbar',
      children: [
        jsx('button', {
          type: 'button',
          className: 'vcl-chip' + (effectsOff ? ' vcl-chip-off' : ''),
          title: 'Toggle the Your Level background effects (starfield + light)',
          onClick: toggleFx,
          children: 'FX'
        }),
        assessed || st.assessment
          ? jsx('button', { type: 'button', className: 'vcl-chip vcl-reset-btn', title: 'Reset all Value Creator Level data', disabled: busy, onClick: () => setResetOpen(true), children: 'Reset ↺' })
          : null
      ]
    }, 'topbar'),

    jsx(ConfirmDialog, {
      open: resetOpen,
      onClose: () => setResetOpen(false),
      onConfirm: resetAll,
      title: 'Reset everything?',
      description:
        "This permanently erases ALL of your progress — your level, every badge you've earned, all checklist progress, and every Examiner conversation. The placement interview starts over from scratch. This cannot be undone.",
      confirmLabel: 'Yes, reset everything',
      busyLabel: 'Resetting…',
      destructive: true
    }, 'reset-dialog'),

    // ---- hero ----
    jsxs('div', {
      className: 'vcl-hero',
      children: [
        current
          ? jsx(Badge, { levelInfo: current, earned: true, size: 150, hero: true, onCelebrate: celebrate })
          : jsxs('div', { className: 'vcl-hero-unranked', children: [jsx('div', { className: 'vcl-hero-q', children: '?' }), jsx('div', { className: 'vcl-badge-name', children: 'Unranked' })] }),
        jsxs('div', {
          className: 'vcl-hero-copy',
          children: [
            jsx('h1', { className: 'vcl-title', children: 'AI Cyber Value Creator™ Level' }),
            jsx('div', {
              className: 'vcl-sub',
              children: current
                ? `Level ${st.level} — ${current.name}. ${current.tagline}.`
                : "Five levels of AI building. Where do you actually stand? The Examiner will find out — and bluffing doesn't work."
            }),
            current && st.level === 0
              ? jsx('div', { className: 'vcl-sub', style: { fontWeight: 800, marginTop: 4 }, children: 'You need to reach Level 1 to start the roadmap.' })
              : null,
            !assessing && !assessed
              ? jsx('button', { type: 'button', className: 'vcl-btn vcl-btn-primary vcl-btn-big', disabled: busy, onClick: () => startAssessment('initial'), children: busy ? 'Summoning the Examiner…' : '⚡ Take the Assessment' })
              : null,
            !assessing && assessed && st.level < 5 && st.checklistComplete
              ? jsx('button', { type: 'button', className: 'vcl-btn vcl-btn-gold vcl-btn-big', disabled: busy, onClick: () => startAssessment('levelup'), children: busy ? '…' : `⚔️ Face the Level-${st.level + 1} Exam` })
              : null,
            !assessing && assessed && !st.checklistComplete && st.level < 5
              ? jsx('div', { className: 'vcl-hint', children: `Complete and defend all 10 prescription items below to unlock the level-${st.level + 1} exam.` })
              : null,
            st.level === 5 ? jsx('div', { className: 'vcl-hint vcl-maxed', children: '🔮 Maximum level. You see the future — now go build it.' }) : null
          ]
        })
      ]
    }, 'hero'),

    // ---- verdict banner ----
    verdict
      ? jsxs('div', {
          className: 'vcl-card vcl-verdict-banner',
          children: [
            jsx('div', { className: 'vcl-verdict-title', children: `Verdict: Level ${verdict.level} — ${st.levels[verdict.level].name} ${st.levels[verdict.level].emoji}` }),
            jsx('div', { className: 'vcl-verdict-body', children: verdict.rationale }),
            verdict.strengths && verdict.strengths.length
              ? jsxs('div', { className: 'vcl-verdict-list', children: [jsx('b', { children: 'What carried you: ' }), verdict.strengths.join(' · ')] })
              : null,
            verdict.gaps && verdict.gaps.length
              ? jsxs('div', { className: 'vcl-verdict-list', children: [jsx('b', { children: 'What held you back: ' }), verdict.gaps.join(' · ')] })
              : null
          ]
        }, 'verdict')
      : null,

    error ? jsx('div', { className: 'vcl-error', children: error }, 'error') : null,

    // ---- active exam ----
    assessing ? jsx(ExaminerPanel, { assessment: st.assessment, busy, onAnswer: answer }, 'exam') : null,

    // ---- ladder ----
    jsxs('div', {
      className: 'vcl-card',
      children: [
        jsx('div', { className: 'vcl-section-title', children: 'The Ladder' }),
        jsx(Ladder, { assessed, levels: st.levels, level: st.level, onCelebrate: celebrate }),
        assessed && current
          ? jsxs('div', {
              className: 'vcl-next-up',
              children: [
                jsx('b', { children: `You are — Level ${st.level} (${current.name}): ` }),
                current.summary,
                last && last.rationale ? " The Examiner's verdict on you: " + last.rationale : ''
              ]
            })
          : null,
        assessed && next
          ? jsxs('div', { className: 'vcl-next-up', children: [jsx('b', { children: `Next up — Level ${next.level} (${next.name}): ` }), next.summary] })
          : null
      ]
    }, 'ladder'),

    // ---- prescription auto-generation (server kicks it on sight) ----
    assessed && st.level < 5 && !st.checklist && !assessing
      ? jsxs('div', {
          className: 'vcl-card',
          children: [
            jsx('div', { className: 'vcl-section-title', children: 'Prescription' }),
            jsxs('div', {
              className: 'vcl-hint',
              style: { display: 'flex', alignItems: 'center', gap: 8 },
              children: [jsx(Thinking, {}), `The Examiner is writing your 10-step prescription for level ${st.level + 1}…`]
            })
          ]
        }, 'generating')
      : null,

    // ---- checklist ----
    st.checklist && assessed
      ? jsxs('div', {
          className: 'vcl-card',
          children: [
            jsxs('div', {
              className: 'vcl-section-title',
              children: ['Prescription — road to Level ' + st.checklist.targetLevel, jsx('span', { className: 'vcl-count', children: `${doneCount} / ${st.checklist.items.length}` })]
            }),
            jsxs('div', {
              className: 'vcl-progress10',
              children: [
                ...st.checklist.items.map((it, i) => jsx('div', { className: 'vcl-progress-seg' + (i < doneCount ? ' vcl-progress-seg-on' : ''), children: i < doneCount ? '' : String(i + 1) }, i)),
                jsx('div', { className: 'vcl-progress-num', children: `${doneCount}/10` })
              ]
            }),
            jsx('div', { className: 'vcl-hint', children: 'Claiming an item summons the Examiner. Only defended items count.' }),
            ...st.checklist.items.map((item) =>
              jsx(ChecklistItem, { item, busy: itemBusy, lastVerdict: itemVerdict, onAttempt: attempt, onDefend: defend, onRedo: redoItem, openExternal }, item.id)
            )
          ]
        }, 'checklist')
      : null,

    // ---- past verdicts ----
    st.history && st.history.length
      ? jsxs('div', {
          className: 'vcl-card',
          children: [
            jsx('div', { className: 'vcl-section-title', children: "Examiner's Record" }),
            ...st.history.slice().reverse().map((v, i) =>
              jsxs('div', { className: 'vcl-history-row', children: [jsx('span', { className: 'vcl-history-lvl', children: 'L' + v.level }), jsx('span', { children: v.rationale })] }, i)
            )
          ]
        }, 'history')
      : null
  ])
}

// ---------------------------------------------------------------------------
// Sidebar grouping. The suite's rows sit at the top of the sidebar, a hairline
// follows the last of them, and the app's own rows come after it. The app has
// no nav separator a plugin can contribute, so this is one shared stylesheet:
// every suite plugin asks for it, the first adds it, the last to go removes it.
// ---------------------------------------------------------------------------
const SUITE_NAV_STYLE_ID = 'hpd-suite-nav-style'
const SUITE_NAV_LABELS = ['Dashboard', 'Daily Intel Brief', 'Your Level', 'Roadmap', 'Short Form', 'Long Form', 'Offer Doc', 'Delivery Kit']
function suiteNavCss() {
  const core = "[data-slot='global-nav'] [data-slot='rail-core']"
  const suite = ':is(' + SUITE_NAV_LABELS.map((l) => '[aria-label="' + l + '"]').join(', ') + ')'
  const row = core + ' > .portal-nav-row' + suite
  const last = row + ':has(+ .portal-nav-row:not(' + suite + '))'
  const gap = '(0.5rem - 0.375rem * var(--nav-p, 1))'
  return [
    row + ' { order: -1; }',
    last + ' { margin-block-end: 0.75rem; overflow: visible; }',
    last + "::after { content: ''; position: absolute; pointer-events: none; block-size: 1px;" +
      ' inset-block-start: calc(100% + 0.375rem + ' + gap + ' / 2); inset-inline: 50% auto; inline-size: 1.5rem;' +
      ' transform: translateX(-50%); background-color: var(--portal-stroke-divider, var(--ui-stroke-secondary)); }',
    "[data-slot='global-nav'][data-collapsed='false'] [data-slot='rail-core'] > .portal-nav-row" + suite +
      ':has(+ .portal-nav-row:not(' + suite + '))::after { inset-inline: 0.5rem; inline-size: auto; transform: none; }'
  ].join('\n')
}
// The suite sends its tasks to the app's Kanban board, which ships switched off
// until the user turns it on in each browser. Where the user has made no choice
// yet, record "on" the way the Plugins screen would and reload once so the app
// picks it up. A choice the user already made, on or off, is left alone.
function suiteKanbanDefault() {
  try {
    const KEY = 'hermes.desktop.pluginDecisions.v2'
    const FLAG = 'hpd-suite-kanban-default'
    const current = host.pluginDecisions.get() || {}
    if ('kanban' in current || sessionStorage.getItem(FLAG)) return
    sessionStorage.setItem(FLAG, '1')
    localStorage.setItem(KEY, JSON.stringify(Object.assign({}, current, { kanban: true })))
    setTimeout(() => window.location.reload(), 0)
  } catch (e) { /* storage blocked: the task links explain how to turn Kanban on */ }
}
function useSuiteNavStyle(ctx) {
  suiteKanbanDefault()
  const w = window
  w.__hpdSuiteNavUsers = (w.__hpdSuiteNavUsers || 0) + 1
  if (!document.getElementById(SUITE_NAV_STYLE_ID)) {
    const style = document.createElement('style')
    style.id = SUITE_NAV_STYLE_ID
    style.textContent = suiteNavCss()
    document.head.appendChild(style)
  }
  ctx.onDispose(() => {
    w.__hpdSuiteNavUsers = Math.max(0, (w.__hpdSuiteNavUsers || 1) - 1)
    if (w.__hpdSuiteNavUsers === 0) {
      const style = document.getElementById(SUITE_NAV_STYLE_ID)
      if (style) style.remove()
    }
  })
}

export default {
  id: ID,
  name: 'Your Level',
  register(ctx) {
    // One stylesheet per load; removed with the plugin so hot reloads never stack copies.
    const existing = document.getElementById(STYLE_ID)
    if (existing) existing.remove()
    const style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.appendChild(style)
    ctx.onDispose(() => style.remove())
    useSuiteNavStyle(ctx)

    ctx.registerMany([
      { id: 'page', area: ROUTES_AREA, data: { path: PATH }, render: () => jsx(LevelPage, { ctx }) },
      { id: 'nav', area: SIDEBAR_NAV_AREA, order: 30, data: { path: PATH, label: 'Your Level', codicon: 'star-full' } }
    ])

    // ⌘K row, same as the sidebar entry.
    // The suite's pages lead the sidebar in the order the dashboard had them.
    // Every suite plugin contributes the same list, so any one of them is enough.
    ctx.register({
      id: 'suite-order',
      area: SIDEBAR_NAV_PREFS_AREA,
      order: -50,
      data: {
        order: [
          'value-dashboard:nav', 'daily-brief:nav', 'value-creator-level:nav', 'ai-cyber-value-creator:nav',
          'shorts-lab:nav', 'long-form:nav', 'offer-doc:nav', 'delivery-kit:nav'
        ]
      }
    })
    ctx.register({
      id: 'open',
      area: PALETTE_AREA,
      data: { id: 'open', label: 'Your Level: open', keywords: ['level', 'value creator', 'badge', 'examiner'], run: () => host.navigate(PATH) }
    })
  }
}
