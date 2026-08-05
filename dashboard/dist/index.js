/**
 * Value Creator Level — Hermes Dashboard Plugin
 *
 * A gamified assessment of the "Levels of AI Building" ladder (1-5). The
 * in-page Examiner (host-owned LLM via the plugin backend) grills the
 * builder, challenges assumptions — hardest at levels 4-5 — then assigns a
 * level, awards a 3D badge, and prescribes a 10-item verified checklist to
 * reach the next level. Checking an item triggers another grilling before
 * it counts. Completing all 10 unlocks the level-up exam.
 *
 * Plain IIFE, no build step. window.__HERMES_PLUGIN_SDK__ for React; canvas
 * starfield + CSS 3D transforms for the visuals (no external libs).
 */
(function () {
  "use strict";

  var SDK = window.__HERMES_PLUGIN_SDK__;
  if (!SDK || !window.__HERMES_PLUGINS__) return;

  var React = SDK.React;
  var h = React.createElement;
  var hooks = SDK.hooks;
  var useState = hooks.useState;
  var useEffect = hooks.useEffect;
  var useCallback = hooks.useCallback;
  var useRef = hooks.useRef;

  var API = "/api/plugins/value-creator-level";

  function api(path, options) {
    return SDK.fetchJSON(API + path, options);
  }

  function postJSON(path, body) {
    return api(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
    });
  }

  var MUTED = "var(--color-muted-foreground, #9aa0b4)";

  // -------------------------------------------------------------------------
  // EFFECTS toggle — a small FX button injected next to the sidebar's
  // theme/language selectors. Toggles the Your Level background effects
  // (starfield + wandering light). Preference persists per browser; the
  // sidebar is host React UI, so an observer re-injects after re-renders.
  // -------------------------------------------------------------------------
  function vclEffectsOff() {
    try { return localStorage.getItem("vcl-effects-off") === "1"; }
    catch (e) { return false; }
  }

  function ensureFxToggle() {
    try {
      if (document.getElementById("vcl-fx-toggle")) return;
      // Locale-independent anchor: the sidebar language switcher is the
      // aside button with aria-haspopup="listbox" (upstream
      // LanguageSwitcher.tsx). Its grandparent row also holds the theme
      // picker — the footer selector row we join.
      // Both the theme and language switchers are listbox buttons; the
      // language one renders last — anchor there so FX sits to its right.
      var listboxBtns = document.querySelectorAll('aside button[aria-haspopup="listbox"]');
      var anchorBtn = listboxBtns[listboxBtns.length - 1];
      if (!anchorBtn) return;
      // Climb the switcher's single-child wrappers to the element that is a
      // direct child of the footer selector row, then insert right after it
      // — same row, immediately to the right of the language button.
      var wrap = anchorBtn;
      while (wrap.parentElement && wrap.parentElement.children.length === 1 &&
             wrap.parentElement.tagName !== "ASIDE") {
        wrap = wrap.parentElement;
      }
      var row = wrap.parentElement;
      if (!row || row.tagName === "ASIDE") return;
      var b = document.createElement("button");
      b.id = "vcl-fx-toggle";
      b.type = "button";
      b.textContent = "FX";
      b.title = "Toggle the Your Level background effects (starfield + light)";
      b.style.cssText =
        "font-family:inherit;font-size:11px;letter-spacing:0.08em;" +
        "font-weight:600;cursor:pointer;background:transparent;border:1px solid " +
        "color-mix(in srgb, currentColor 25%, transparent);border-radius:6px;" +
        "padding:1px 7px;color:inherit;line-height:1.6;order:99;";
      function paint() {
        b.style.opacity = vclEffectsOff() ? "0.35" : "1";
        b.style.textDecoration = vclEffectsOff() ? "line-through" : "none";
      }
      b.onclick = function () {
        try {
          localStorage.setItem("vcl-effects-off", vclEffectsOff() ? "0" : "1");
        } catch (e) {}
        paint();
        window.dispatchEvent(new CustomEvent("vcl-effects-change"));
      };
      paint();
      row.appendChild(b);   // last in the selector row — right of the language button
    } catch (e) { /* footer styling nicety only */ }
  }
  ensureFxToggle();
  try {
    new MutationObserver(function () { ensureFxToggle(); })
      .observe(document.body, { childList: true, subtree: true });
  } catch (e) {}

  var LEVEL_COLORS = {
    0: ["#fbbf24", "#fef9c3"],   // curious — warm lightbulb glow
    1: ["#ff6b35", "#ffd166"],   // spark — ember
    2: ["#4ecdc4", "#a8e6cf"],   // listener — teal
    3: ["#5b8cff", "#9d6bff"],   // amplifier — signal blue/violet
    4: ["#b56bff", "#ff6bd6"],   // thesis — diamond magenta
    5: ["#ffd700", "#fff3b0"],   // oracle — gold
  };

  // -------------------------------------------------------------------------
  // Ambient starfield — a subtle full-viewport layer of slowly drifting,
  // gently twinkling dust in three parallax depths, plus a soft light that
  // wanders the page on a slow Lissajous path. Fixed to the viewport so it
  // covers the whole page at any scroll position. All colors derive from the
  // active hermes theme (--color-primary / --color-foreground), re-resolved
  // when the theme changes, so every theme gets its own shades.
  // -------------------------------------------------------------------------
  var _themeProbeCanvas = null;
  // Themes emit modern color syntax (color-mix, color(srgb …)) — let the
  // canvas parse any CSS color: paint 1px and read it back.
  function parseCssColor(col, fallback) {
    if (!_themeProbeCanvas) {
      _themeProbeCanvas = document.createElement("canvas");
      _themeProbeCanvas.width = _themeProbeCanvas.height = 1;
    }
    var x = _themeProbeCanvas.getContext("2d", { willReadFrequently: true });
    x.fillStyle = fallback;      // stays if `col` fails to parse
    x.fillStyle = col;
    x.clearRect(0, 0, 1, 1);
    x.fillRect(0, 0, 1, 1);
    var d = x.getImageData(0, 0, 1, 1).data;
    return { r: d[0], g: d[1], b: d[2] };
  }
  function resolveThemeRgb(varName, fallback) {
    var probe = document.createElement("span");
    probe.style.color = "var(" + varName + ", " + fallback + ")";
    probe.style.display = "none";
    document.body.appendChild(probe);
    var col = getComputedStyle(probe).color;
    probe.remove();
    return parseCssColor(col, fallback);
  }

  function Starfield() {
    var ref = useRef(null);
    useEffect(function () {
      var canvas = ref.current;
      if (!canvas) return;
      var ctx = canvas.getContext("2d");
      var stars = [];
      var N = 140;
      var pointer = { x: 0, y: 0 };
      var eased = { x: 0, y: 0 };
      var raf = 0;
      var running = true;
      var dpr = window.devicePixelRatio || 1;
      var theme = { r: 20, g: 184, b: 166 };
      var fore = { r: 230, g: 230, b: 240 };
      var lightTheme = false;
      var moteBase = 255;   // blend dust toward white (dark themes)

      function refreshPalette() {
        theme = resolveThemeRgb("--color-primary", "#14b8a6");
        fore = parseCssColor(getComputedStyle(document.body).color, "#e6e6f0");
        // hermes defines no --color-background; the card tone tracks the
        // theme's lightness, so use its luminance to pick dust polarity.
        var card = resolveThemeRgb("--color-card", "#16162a");
        var lum = 0.2126 * card.r + 0.7152 * card.g + 0.0722 * card.b;
        lightTheme = lum > 140;
        moteBase = lightTheme ? 0 : 255;   // dark motes on light themes
      }
      // Theme switches change CSS vars via class/attribute flips on the
      // document — watch for them, with a slow poll as the safety net.
      var mo = new MutationObserver(refreshPalette);
      mo.observe(document.documentElement,
        { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
      if (document.body) {
        mo.observe(document.body,
          { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
      }
      var poll = setInterval(refreshPalette, 3000);

      function resize() {
        dpr = window.devicePixelRatio || 1;
        canvas.width = window.innerWidth * dpr;
        canvas.height = window.innerHeight * dpr;
      }
      for (var i = 0; i < N; i++) {
        stars.push({
          x: Math.random(), y: Math.random(),
          depth: 0.35 + Math.random() * 0.65,     // 0=far, 1=near
          phase: Math.random() * Math.PI * 2,
          twinkle: 0.4 + Math.random() * 0.8,
          themed: Math.random() < 0.45,            // themed vs neutral dust
        });
      }

      function frame(t) {
        if (!running) return;
        var w = canvas.width, hgt = canvas.height;
        if (effectsOff) {                          // FX toggle: idle cheaply
          ctx.clearRect(0, 0, w, hgt);
          raf = requestAnimationFrame(frame);
          return;
        }
        eased.x += (pointer.x - eased.x) * 0.03;   // lazy parallax follow
        eased.y += (pointer.y - eased.y) * 0.03;
        ctx.clearRect(0, 0, w, hgt);

        // The wandering light: a large, soft, theme-tinted glow drifting on
        // a slow Lissajous path (one loop takes minutes).
        var lx = (0.5 + 0.34 * Math.sin(t * 0.000041)) * w;
        var ly = (0.42 + 0.30 * Math.sin(t * 0.000029 + 1.7)) * hgt;
        var lr = Math.max(w, hgt) * 0.42;
        var glow = ctx.createRadialGradient(lx, ly, 0, lx, ly, lr);
        glow.addColorStop(0, "rgba(" + theme.r + "," + theme.g + "," + theme.b + ",0.34)");
        glow.addColorStop(0.55, "rgba(" + theme.r + "," + theme.g + "," + theme.b + ",0.13)");
        glow.addColorStop(1, "rgba(" + theme.r + "," + theme.g + "," + theme.b + ",0)");
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, w, hgt);

        // A second, dimmer counter-drifting light in the foreground tone.
        var l2x = (0.5 - 0.38 * Math.sin(t * 0.000033 + 0.6)) * w;
        var l2y = (0.55 + 0.28 * Math.cos(t * 0.000047)) * hgt;
        var g2 = ctx.createRadialGradient(l2x, l2y, 0, l2x, l2y, lr * 0.7);
        g2.addColorStop(0, "rgba(" + fore.r + "," + fore.g + "," + fore.b + "," +
        (lightTheme ? 0.09 : 0.13) + ")");
        g2.addColorStop(1, "rgba(" + fore.r + "," + fore.g + "," + fore.b + ",0)");
        ctx.fillStyle = g2;
        ctx.fillRect(0, 0, w, hgt);

        for (var i = 0; i < N; i++) {
          var s = stars[i];
          s.x += 0.000012 * (0.3 + s.depth);       // barely-there drift
          s.y -= 0.0000048 * (0.3 + s.depth);
          if (s.x > 1.02) s.x = -0.02;
          if (s.y < -0.02) s.y = 1.02;
          var px = (s.x + eased.x * 0.012 * s.depth) * w;
          var py = (s.y + eased.y * 0.012 * s.depth) * hgt;
          var a = (0.10 + 0.16 * s.depth) *
            (0.7 + 0.3 * Math.sin(t * 0.00045 * s.twinkle + s.phase));
          // Dust color: mostly-white blended toward the theme for "themed"
          // motes, toward the foreground tone for neutral ones.
          var base = s.themed ? theme : fore;
          var cr = Math.round(base.r * 0.45 + moteBase * 0.55);
          var cg = Math.round(base.g * 0.45 + moteBase * 0.55);
          var cb = Math.round(base.b * 0.45 + moteBase * 0.55);
          ctx.beginPath();
          ctx.fillStyle = "rgba(" + cr + "," + cg + "," + cb + "," + a + ")";
          ctx.arc(px, py, (0.5 + s.depth * 0.9) * dpr, 0, Math.PI * 2);
          ctx.fill();
        }
        raf = requestAnimationFrame(frame);
      }
      function onMove(e) {
        pointer.x = (e.clientX / window.innerWidth - 0.5) * 2;
        pointer.y = (e.clientY / window.innerHeight - 0.5) * 2;
      }
      var effectsOff = vclEffectsOff();
      function onFx() {
        effectsOff = vclEffectsOff();
        canvas.style.display = effectsOff ? "none" : "";
      }
      onFx();
      window.addEventListener("vcl-effects-change", onFx);
      refreshPalette();
      resize();
      window.addEventListener("resize", resize);
      window.addEventListener("mousemove", onMove);
      raf = requestAnimationFrame(frame);
      return function () {
        running = false;
        cancelAnimationFrame(raf);
        clearInterval(poll);
        mo.disconnect();
        window.removeEventListener("vcl-effects-change", onFx);
        window.removeEventListener("resize", resize);
        window.removeEventListener("mousemove", onMove);
      };
    }, []);
    return h("canvas", { ref: ref, className: "vcl-starfield" });
  }

  // -------------------------------------------------------------------------
  // Confetti burst (level-up celebration)
  // -------------------------------------------------------------------------
  function burstConfetti(container) {
    if (!container) return;
    var colors = ["#ffd700", "#ff6b35", "#4ecdc4", "#5b8cff", "#b56bff", "#ff6bd6"];
    for (var i = 0; i < 80; i++) {
      var p = document.createElement("div");
      p.className = "vcl-confetti";
      p.style.background = colors[i % colors.length];
      p.style.left = 50 + (Math.random() - 0.5) * 30 + "%";
      p.style.setProperty("--dx", (Math.random() - 0.5) * 90 + "vw");
      p.style.setProperty("--dy", -(20 + Math.random() * 60) + "vh");
      p.style.setProperty("--rot", Math.random() * 1080 + "deg");
      p.style.animationDelay = Math.random() * 0.3 + "s";
      container.appendChild(p);
      (function (el) {
        setTimeout(function () { el.remove(); }, 3800);
      })(p);
    }
  }

  // -------------------------------------------------------------------------
  // 3D badge medallion — CSS perspective tilt following the pointer.
  // -------------------------------------------------------------------------
  function Badge(props) {
    var lv = props.levelInfo;      // {level, name, emoji, tagline}
    var earned = props.earned;
    var size = props.size || 130;
    var ref = useRef(null);
    var colors = LEVEL_COLORS[lv.level] || ["#888", "#bbb"];

    function onMove(e) {
      var el = ref.current;
      if (!el || !earned) return;
      var r = el.getBoundingClientRect();
      var x = (e.clientX - r.left) / r.width - 0.5;
      var y = (e.clientY - r.top) / r.height - 0.5;
      el.style.transform =
        "perspective(600px) rotateY(" + x * 34 + "deg) rotateX(" + (-y * 34) + "deg) scale(1.06)";
    }
    function onLeave() {
      var el = ref.current;
      if (el) el.style.transform = "";
    }
    function onClick() {
      // Earned badges celebrate on click; locked ones stay silent.
      if (earned && props.onCelebrate) props.onCelebrate();
    }

    return h("div", {
      className: "vcl-badge-wrap" + (props.hero ? " vcl-badge-hero" : ""),
      title: earned ? (lv.name + " — " + lv.tagline) : ("Locked — reach level " + lv.level),
    },
      h("div", {
        ref: ref,
        className: "vcl-badge" + (earned ? " vcl-badge-earned" : " vcl-badge-locked"),
        style: {
          width: size + "px", height: size + "px",
          "--c1": colors[0], "--c2": colors[1],
        },
        onMouseMove: onMove,
        onMouseLeave: onLeave,
        onClick: onClick,
      },
        h("div", { className: "vcl-badge-ring" }),
        h("div", { className: "vcl-badge-face" },
          h("div", { className: "vcl-badge-emoji", style: { fontSize: size * 0.34 + "px" } },
            earned ? lv.emoji : "🔒"),
          h("div", { className: "vcl-badge-lvl" }, "LVL " + lv.level)),
        earned ? h("div", { className: "vcl-badge-shine" }) : null),
      h("div", { className: "vcl-badge-name" + (earned ? "" : " vcl-dim") }, lv.name));
  }

  // -------------------------------------------------------------------------
  // Examiner chat panel (placement + level-up exams)
  // -------------------------------------------------------------------------
  function ExaminerPanel(props) {
    var assessment = props.assessment;   // {mode, messages:[{role,text}]}
    var busy = props.busy;
    var draftSt = useState("");
    var draft = draftSt[0], setDraft = draftSt[1];
    var endRef = useRef(null);
    var inputRef = useRef(null);

    useEffect(function () {
      if (endRef.current) endRef.current.scrollIntoView({ behavior: "smooth" });
      if (!busy && inputRef.current) inputRef.current.focus();
    }, [assessment && assessment.messages.length, busy]);

    function send() {
      var t = draft.trim();
      if (!t || busy) return;
      setDraft("");
      props.onAnswer(t);
    }

    var nAnswers = assessment
      ? assessment.messages.filter(function (m) { return m.role === "builder"; }).length
      : 0;

    return h("div", { className: "vcl-card vcl-exam" },
      h("div", { className: "vcl-exam-head" },
        h("span", { className: "vcl-exam-title" },
          assessment && assessment.mode === "levelup"
            ? h(React.Fragment, null, h("span", { className: "vcl-exam-icon" }, "⚔️"),
                " Level-Up Exam — Level " + assessment.targetLevel)
            : h(React.Fragment, null, h("span", { className: "vcl-exam-icon" }, "🔍"),
                " The Examiner")),
        h("span", { className: "vcl-exam-progress" },
          nAnswers > 0 ? "Round " + nAnswers : "")),
      h("div", { className: "vcl-exam-log" },
        assessment.messages.map(function (m, i) {
          return h("div", {
            key: i,
            className: "vcl-msg " + (m.role === "examiner" ? "vcl-msg-exam" : "vcl-msg-user"),
          }, m.text);
        }),
        busy ? h("div", { className: "vcl-msg vcl-msg-exam vcl-thinking" },
          h("span", null, "●"), h("span", null, "●"), h("span", null, "●")) : null,
        h("div", { ref: endRef })),
      h("div", { className: "vcl-exam-input" },
        h("textarea", {
          ref: inputRef,
          className: "vcl-textarea",
          placeholder: "Answer honestly — the Examiner smells bluff… (Enter sends, Shift+Enter for a new line)",
          value: draft,
          rows: 3,
          disabled: busy,
          onChange: function (e) { setDraft(e.target.value); },
          onKeyDown: function (e) {
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
          },
        }),
        h("button", { className: "vcl-btn vcl-btn-primary", onClick: send, disabled: busy || !draft.trim() },
          busy ? "…" : "Answer")));
  }

  // -------------------------------------------------------------------------
  // Checklist with attempt → challenge → defend flow
  // -------------------------------------------------------------------------
  function ChecklistItem(props) {
    var item = props.item;
    var busy = props.busy === item.id;
    var openSt = useState(false);
    var open = openSt[0], setOpen = openSt[1];
    var evSt = useState("");
    var ev = evSt[0], setEv = evSt[1];
    var ansSt = useState("");
    var ans = ansSt[0], setAns = ansSt[1];

    var done = item.status === "done";
    var challenged = item.status === "challenged";

    return h("div", { className: "vcl-check-item" + (done ? " vcl-check-done" : "") },
      h("div", { className: "vcl-check-row", onClick: function () { if (!done) setOpen(!open); } },
        h("span", { className: "vcl-checkbox" + (done ? " vcl-checkbox-on" : "") },
          done ? "✓" : ""),
        h("div", { className: "vcl-check-text" },
          h("div", null, item.text),
          h("div", { className: "vcl-check-proof" }, "Proof: " + item.proof),
          item.attempts > 1 && !done
            ? h("div", { className: "vcl-check-attempts" }, "Attempts: " + item.attempts)
            : null),
        done
          ? h("button", {
              className: "vcl-redo-btn",
              title: "Remove the check mark and redo this step (you'll be grilled again)",
              onClick: function (e) {
                e.stopPropagation();
                props.onRedo(item.id);
              },
            }, "↺ Redo")
          : h("span", { className: "vcl-check-caret" }, open ? "▾" : "▸")),
      !done && open ? h("div", { className: "vcl-check-body" },
        item.advice ? h("div", { className: "vcl-advice" },
          h("div", { className: "vcl-advice-label" }, "💡 How to do it"),
          h("div", null, item.advice)) : null,
        item.references && item.references.length ? h("div", { className: "vcl-refs" },
          h("div", { className: "vcl-advice-label" }, "📚 Where to learn"),
          item.references.map(function (r, i) {
            // The examiner names resources but never emits URLs (they would
            // be hallucinated) — link each to a web search on the resource
            // name so the destination is always real.
            var name = r.split(/\s+[—–-]\s+/)[0] || r;
            return h("a", {
              key: i,
              className: "vcl-ref-row vcl-ref-link",
              href: "https://www.google.com/search?q=" + encodeURIComponent(name),
              target: "_blank",
              rel: "noreferrer",
              title: "Search: " + name,
            }, "• " + r + " ↗");
          })) : null,
        challenged
          ? h("div", null,
              h("div", { className: "vcl-challenge" },
                h("span", { className: "vcl-exam-icon vcl-exam-icon-sm" }, "🔍"),
                " " + item.challenge),
              h("textarea", {
                className: "vcl-textarea",
                rows: 2,
                placeholder: "Defend it — specifics only…",
                value: ans,
                disabled: busy,
                onChange: function (e) { setAns(e.target.value); },
              }),
              h("button", {
                className: "vcl-btn vcl-btn-primary",
                disabled: busy || !ans.trim(),
                onClick: function () { props.onDefend(item.id, ans.trim()); setAns(""); },
              }, busy ? "Judging…" : "Submit defense"))
          : h("div", null,
              h("textarea", {
                className: "vcl-textarea",
                rows: 2,
                placeholder: "What did you actually do? Evidence, not intentions…",
                value: ev,
                disabled: busy,
                onChange: function (e) { setEv(e.target.value); },
              }),
              h("button", {
                className: "vcl-btn",
                disabled: busy || !ev.trim(),
                onClick: function () { props.onAttempt(item.id, ev.trim()); },
              }, busy ? "Summoning Examiner…" : "I did this ✋"))) : null,
      props.lastVerdict && props.lastVerdict.itemId === item.id
        ? h("div", {
            className: "vcl-item-verdict " +
              (props.lastVerdict.passed ? "vcl-verdict-pass" : "vcl-verdict-fail"),
          }, (props.lastVerdict.passed ? "✅ " : "❌ ") + props.lastVerdict.rationale)
        : null);
  }

  // -------------------------------------------------------------------------
  // Level ladder
  // -------------------------------------------------------------------------
  function Ladder(props) {
    return h("div", { className: "vcl-ladder" },
      props.levels.map(function (lv) {
        return h(Badge, {
          key: lv.level,
          levelInfo: lv,
          earned: !!props.assessed && props.level >= lv.level,
          size: 92,
          onCelebrate: props.onCelebrate,
        });
      }));
  }

  // -------------------------------------------------------------------------
  // Page
  // -------------------------------------------------------------------------
  function LevelPage() {
    var stateSt = useState(null);
    var st = stateSt[0], setSt = stateSt[1];
    var errSt = useState(null);
    var error = errSt[0], setError = errSt[1];
    var busySt = useState(false);
    var busy = busySt[0], setBusy = busySt[1];
    var itemBusySt = useState(null);
    var itemBusy = itemBusySt[0], setItemBusy = itemBusySt[1];
    var verdictSt = useState(null);          // last level verdict (banner)
    var verdict = verdictSt[0], setVerdict = verdictSt[1];
    var itemVerdictSt = useState(null);      // last checklist item verdict
    var itemVerdict = itemVerdictSt[0], setItemVerdict = itemVerdictSt[1];
    var resetOpenSt = useState(false);       // reset-everything confirm modal
    var resetOpen = resetOpenSt[0], setResetOpen = resetOpenSt[1];
    var confettiRef = useRef(null);

    var celebrate = useCallback(function () {
      burstConfetti(confettiRef.current);
    }, []);

    var refresh = useCallback(function () {
      return api("/state")
        .then(function (d) { setSt(d); setError(null); })
        .catch(function (e) { setError(String((e && e.message) || e)); });
    }, []);
    useEffect(function () { refresh(); }, [refresh]);
    useEffect(function () {
      if (!st || !st.checklistGenerating) return;
      // Interval, not a one-shot: the effect deps don't change between
      // polls while generation runs, so a setTimeout would fire once and
      // never re-arm (the bug that made 'prescribing…' hang until a manual
      // refresh). The interval survives until checklistGenerating flips.
      var iv = window.setInterval(refresh, 4000);
      return function () { window.clearInterval(iv); };
    }, [st && st.checklistGenerating, refresh]);

    function startAssessment(mode) {
      setBusy(true); setVerdict(null);
      postJSON("/assess/start", { mode: mode })
        .then(function () { return refresh(); })
        .catch(function (e) { setError(String((e && e.message) || e)); })
        .then(function () { setBusy(false); });
    }

    function answer(text) {
      setBusy(true);
      postJSON("/assess/answer", { text: text })
        .then(function (r) {
          if (r && r.action === "verdict") {
            setVerdict(r.verdict);
            // A determined level is a celebration — every placement verdict
            // and every PASSED level-up. Only a failed level-up stays quiet.
            var celebrate = r.verdict.mode !== "levelup" ||
              (r.state && st && r.state.level > st.level);
            if (celebrate) burstConfetti(confettiRef.current);
          }
          return refresh();
        })
        .catch(function (e) { setError(String((e && e.message) || e)); })
        .then(function () { setBusy(false); });
    }

    function attempt(itemId, evidence) {
      setItemBusy(itemId); setItemVerdict(null);
      postJSON("/checklist/attempt", { itemId: itemId, evidence: evidence })
        .then(function () { return refresh(); })
        .catch(function (e) { setError(String((e && e.message) || e)); })
        .then(function () { setItemBusy(null); });
    }

    function redoItem(itemId) {
      setItemBusy(itemId); setItemVerdict(null);
      postJSON("/checklist/redo", { itemId: itemId })
        .then(function () { return refresh(); })
        .catch(function (e) { setError(String((e && e.message) || e)); })
        .then(function () { setItemBusy(null); });
    }

    function resetAll() {
      setBusy(true);
      postJSON("/reset-all", {})
        .then(function () {
          setResetOpen(false);
          setVerdict(null);
          setItemVerdict(null);
          return refresh();
        })
        .catch(function (e) { setError(String((e && e.message) || e)); })
        .then(function () { setBusy(false); });
    }

    function defend(itemId, answerText) {
      setItemBusy(itemId);
      postJSON("/checklist/defend", { itemId: itemId, answer: answerText })
        .then(function (r) {
          if (r) {
            setItemVerdict({ itemId: itemId, passed: r.passed, rationale: r.rationale });
            if (r.passed) burstConfetti(confettiRef.current);
          }
          return refresh();
        })
        .catch(function (e) { setError(String((e && e.message) || e)); })
        .then(function () { setItemBusy(null); });
    }

    if (!st) {
      return h("div", { className: "vcl-page" }, h(Starfield, null),
        h("div", { className: "vcl-loading" }, error ? "Error: " + error : "Loading…"));
    }

    var assessed = !!st.assessed;
    var current = assessed ? st.levels[st.level] : null;
    var next = st.level < 5 ? st.levels[st.level + 1] : null;
    var assessing = !!st.assessment;
    var doneCount = st.checklist
      ? st.checklist.items.filter(function (i) { return i.status === "done"; }).length
      : 0;

    return h("div", { className: "vcl-page" },
      h(Starfield, null),
      h("div", { ref: confettiRef, className: "vcl-confetti-layer" }),
      h("div", { className: "vcl-content" },

        // ---- reset (only when there is something to lose) ----
        assessed || st.assessment
          ? h("button", {
              className: "vcl-btn vcl-reset-btn",
              title: "Reset all Value Creator Level data",
              disabled: busy,
              onClick: function () { setResetOpen(true); },
            }, "Reset ↺")
          : null,

        // ---- reset confirm modal ----
        resetOpen
          ? h("div", {
              className: "vcl-modal-overlay",
              onClick: function (e) {
                if (e.target === e.currentTarget && !busy) setResetOpen(false);
              },
            },
              h("div", { className: "vcl-modal" },
                h("div", { className: "vcl-modal-title" }, "Reset everything?"),
                h("div", { className: "vcl-modal-body" },
                  "This permanently erases ALL of your progress — your level, " +
                  "every badge you've earned, all checklist progress, and every " +
                  "Examiner conversation. The placement interview starts over " +
                  "from scratch. This cannot be undone."),
                h("div", { className: "vcl-modal-actions" },
                  h("button", {
                    className: "vcl-btn",
                    disabled: busy,
                    onClick: function () { setResetOpen(false); },
                  }, "Cancel"),
                  h("button", {
                    className: "vcl-btn vcl-btn-danger",
                    disabled: busy,
                    onClick: resetAll,
                  }, busy ? "Resetting…" : "Yes, reset everything"))))
          : null,

        // ---- hero ----
        h("div", { className: "vcl-hero" },
          current
            ? h(Badge, { levelInfo: current, earned: true, size: 150, hero: true,
                         onCelebrate: celebrate })
            : h("div", { className: "vcl-hero-unranked" },
                h("div", { className: "vcl-hero-q" }, "?"),
                h("div", { className: "vcl-badge-name" }, "Unranked")),
          h("div", { className: "vcl-hero-copy" },
            h("h1", { className: "vcl-title" }, "AI Cyber Value Creator™ Level"),
            h("div", { className: "vcl-sub" },
              current
                ? "Level " + st.level + " — " + current.name + ". " + current.tagline + "."
                : "Five levels of AI building. Where do you actually stand? " +
                  "The Examiner will find out — and bluffing doesn't work."),
            current && st.level === 0
              ? h("div", { className: "vcl-sub", style: { fontWeight: 800, marginTop: 4 } },
                  "You need to reach Level 1 to start the roadmap.")
              : null,
            !assessing && !assessed
              ? h("button", {
                  className: "vcl-btn vcl-btn-primary vcl-btn-big",
                  disabled: busy,
                  onClick: function () { startAssessment("initial"); },
                }, busy ? "Summoning the Examiner…" : "⚡ Take the Assessment")
              : null,
            !assessing && assessed && st.level < 5 && st.checklistComplete
              ? h("button", {
                  className: "vcl-btn vcl-btn-gold vcl-btn-big",
                  disabled: busy,
                  onClick: function () { startAssessment("levelup"); },
                }, busy ? "…" : "⚔️ Face the Level-" + (st.level + 1) + " Exam")
              : null,
            !assessing && assessed && !st.checklistComplete && st.level < 5
              ? h("div", { className: "vcl-hint" },
                  "Complete and defend all 10 prescription items below to unlock the level-" +
                  (st.level + 1) + " exam.")
              : null,
            st.level === 5
              ? h("div", { className: "vcl-hint vcl-maxed" },
                  "🔮 Maximum level. You see the future — now go build it.")
              : null)),

        // ---- verdict banner ----
        verdict ? h("div", { className: "vcl-card vcl-verdict-banner" },
          h("div", { className: "vcl-verdict-title" },
            "Verdict: Level " + verdict.level + " — " +
            st.levels[verdict.level].name + " " + st.levels[verdict.level].emoji),
          h("div", { className: "vcl-verdict-body" }, verdict.rationale),
          verdict.strengths && verdict.strengths.length
            ? h("div", { className: "vcl-verdict-list" },
                h("b", null, "What carried you: "), verdict.strengths.join(" · "))
            : null,
          verdict.gaps && verdict.gaps.length
            ? h("div", { className: "vcl-verdict-list" },
                h("b", null, "What held you back: "), verdict.gaps.join(" · "))
            : null) : null,

        error ? h("div", { className: "vcl-error" }, error) : null,

        // ---- active exam ----
        assessing
          ? h(ExaminerPanel, { assessment: st.assessment, busy: busy, onAnswer: answer })
          : null,

        // ---- ladder ----
        h("div", { className: "vcl-card" },
          h("div", { className: "vcl-section-title" }, "The Ladder"),
          h(Ladder, { assessed: assessed, levels: st.levels, level: st.level, onCelebrate: celebrate }),
          assessed && current
            ? h("div", { className: "vcl-next-up" },
                h("b", null, "You are — Level " + st.level + " (" + current.name + "): "),
                current.summary,
                (function () {
                  var last = (st.history || [])[st.history.length - 1];
                  return last && last.rationale
                    ? " The Examiner's verdict on you: " + last.rationale
                    : "";
                })())
            : null,
          assessed && next
            ? h("div", { className: "vcl-next-up" },
                h("b", null, "Next up — Level " + next.level + " (" + next.name + "): "),
                next.summary)
            : null),

        // ---- prescription auto-generation (server kicks it on sight) ----
        assessed && st.level < 5 && !st.checklist && !assessing
          ? h("div", { className: "vcl-card" },
              h("div", { className: "vcl-section-title" }, "Prescription"),
              h("div", { className: "vcl-hint", style: { display: "flex", alignItems: "center", gap: 8 } },
                h("span", { className: "vcl-thinking" },
                  h("span", null, "●"), h("span", null, "●"), h("span", null, "●")),
                "The Examiner is writing your 10-step prescription for level " +
                (st.level + 1) + "…"))
          : null,

        // ---- checklist ----
        st.checklist && assessed
          ? h("div", { className: "vcl-card" },
              h("div", { className: "vcl-section-title" },
                "Prescription — road to Level " + st.checklist.targetLevel,
                h("span", { className: "vcl-count" }, doneCount + " / " +
                  st.checklist.items.length)),
              h("div", { className: "vcl-progress10" },
                st.checklist.items.map(function (it, i) {
                  return h("div", {
                    key: i,
                    className: "vcl-progress-seg" + (i < doneCount ? " vcl-progress-seg-on" : ""),
                  }, i < doneCount ? "" : (i + 1));
                }),
                h("div", { className: "vcl-progress-num" }, doneCount + "/10")),
              h("div", { className: "vcl-hint" },
                "Claiming an item summons the Examiner. Only defended items count."),
              st.checklist.items.map(function (item) {
                return h(ChecklistItem, {
                  key: item.id, item: item, busy: itemBusy,
                  lastVerdict: itemVerdict,
                  onAttempt: attempt, onDefend: defend, onRedo: redoItem,
                });
              }))
          : null,

        // ---- past verdicts ----
        st.history && st.history.length
          ? h("div", { className: "vcl-card" },
              h("div", { className: "vcl-section-title" }, "Examiner's Record"),
              st.history.slice().reverse().map(function (v, i) {
                return h("div", { key: i, className: "vcl-history-row" },
                  h("span", { className: "vcl-history-lvl" }, "L" + v.level),
                  h("span", null, v.rationale));
              }))
          : null));
  }

  window.__HERMES_PLUGINS__.register("value-creator-level", LevelPage);
})();
