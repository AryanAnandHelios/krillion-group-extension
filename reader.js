// Reads the Krillion page. It only looks at what's already on your screen:
// which phase the dive is in, the tier you just landed, and the end screen.

var KPReader = (() => {
  const ROUNDS = 7;

  function text(el) {
    return el ? el.textContent.trim() : "";
  }

  function toNumber(str) {
    const digits = String(str).replace(/[^0-9]/g, "");
    return digits ? parseInt(digits, 10) : null;
  }

  // "+60 PTS · sink 600m" -> 60. A miss or a timeout shows no points -> 0.
  function pointsFrom(str) {
    const m = String(str).match(/\+?\s*(\d+)\s*PTS/i);
    return m ? parseInt(m[1], 10) : 0;
  }

  // The end screen lists every round as a button:
  // [round number] [tier icon] [prompt + answer] [points] [+]
  function readEndScreen(doc) {
    const done = doc.querySelector(".ds-done");
    if (!done) return null;
    const answers = {};
    done.querySelectorAll("li > button[aria-expanded]").forEach((btn) => {
      const spans = Array.from(btn.children)
        .filter((el) => el.tagName === "SPAN")
        .map((el) => el.textContent.trim());
      const round = toNumber(spans[0]);
      const pts = spans.slice(1).map(toNumber).find((n) => n !== null);
      const lines = btn.querySelectorAll("div p");
      if (!round || round > ROUNDS) return;
      const second = text(lines[1]);
      answers["r" + round] = {
        q: text(lines[0]),
        a: /chose this/i.test(second) ? "" : second,
        pts: pts || 0,
      };
    });
    return Object.keys(answers).length === ROUNDS ? answers : null;
  }

  function read(doc) {
    doc = doc || document;
    const root = doc.querySelector(".ds-root");
    if (!root) return null;

    const phase = root.getAttribute("data-phase") || "";
    const roundsDone = doc.querySelectorAll(".ds-hud .ds-dots i.done").length;
    const scoreText = text(doc.querySelector(".ds-score-num"));
    const state = {
      phase,
      roundsDone,
      score: scoreText ? toNumber(scoreText) : null,
      rounds: {},
      finished: false,
      answers: null,
    };

    // Right after you answer, the HUD has already marked that round done,
    // so the number of finished dots is the round you just played.
    if (phase === "feedback" && roundsDone > 0) {
      const landed = doc.querySelectorAll(".ds-landed");
      const last = landed[landed.length - 1];
      if (last) state.rounds["r" + roundsDone] = { pts: pointsFrom(text(last.querySelector(".tpts"))) };
    }

    if (phase === "done") {
      const answers = readEndScreen(doc);
      if (answers) {
        state.finished = true;
        state.answers = answers;
        for (const [key, a] of Object.entries(answers)) state.rounds[key] = { pts: a.pts };
      }
    }

    return state;
  }

  return { read, ROUNDS };
})();
