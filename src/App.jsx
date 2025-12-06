import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import interactionPlugin from "@fullcalendar/interaction";

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

/* ===== Tunables ===== */
const COOLDOWN = 700;
const ADD_COOLDOWN = 1200;
const HOLD_PINCH_MIN = 350;

/* Add via Open-Palm hold */
const ADD_HOLD_MS = 600;

export default function App() {
  const calRef = useRef(null);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const pageRef = useRef(null);

  const [status, setStatus] = useState("Booting…");
  const [fatal, setFatal] = useState(null);

  // Add dialog state
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [start, setStart] = useState(isoLocal(new Date(), { h: 9, m: 0 }));
  const [end, setEnd] = useState(isoLocal(new Date(), { h: 9, m: 30 }));
  const [notes, setNotes] = useState("");

  // Voice
  const recRef = useRef(null);
  const [micOn, setMicOn] = useState(false);

  // Gesture debouncing
  const lastGestureAt = useRef(0);
  const lastAddAt = useRef(0);

  // Track last-added for jump/highlight; selected event for deletion
  const [lastAddedId, setLastAddedId] = useState(null);
  const [selectedEventId, setSelectedEventId] = useState(null);

  const api = () => calRef.current?.getApi();
  const changeView = (v) => api()?.changeView(v);

  const openAddDialog = (base) => {
    if (open) return;
    const b = base || new Date();
    const s = new Date(b);
    const e = new Date(b);
    e.setMinutes(e.getMinutes() + 30);
    setTitle("");
    setNotes("");
    setStart(isoLocal(s, { h: s.getHours(), m: s.getMinutes() }));
    setEnd(isoLocal(e, { h: e.getHours(), m: e.getMinutes() }));
    setOpen(true);
  };

  const confirmAdd = () => {
    const id = crypto?.randomUUID?.() || String(Date.now());
    const startDate = new Date(start);
    const endDate = new Date(end);

    const ev = api()?.addEvent({
      id,
      title: (title || "").trim() || "New Event",
      start: startDate,
      end: endDate,
      extendedProps: { description: notes || "" },
    });

    setLastAddedId(id);
    lastAddAt.current = performance.now();
    setOpen(false);

    if (ev) {
      const cal = api();
      cal.gotoDate(ev.start);
      cal.changeView("timeGridDay");
    }
    setStatus("Added event");
  };

  const deleteSelected = () => {
    if (!selectedEventId) return;
    const ev = api()?.getEventById(selectedEventId);
    if (ev) {
      ev.remove();
      setStatus(`Deleted: ${ev.title || ev.id}`);
    }
    setSelectedEventId(null);
  };

  // Freeze background when modal open
  useEffect(() => {
    const prev = document.body.style.overflow;
    if (open) {
      document.body.style.overflow = "hidden";
      pageRef.current?.setAttribute("inert", "");
      pageRef.current?.setAttribute("aria-hidden", "true");
    } else {
      document.body.style.overflow = prev || "";
      pageRef.current?.removeAttribute("inert");
      pageRef.current?.removeAttribute("aria-hidden");
    }
    return () => {
      document.body.style.overflow = prev || "";
      pageRef.current?.removeAttribute("inert");
      pageRef.current?.removeAttribute("aria-hidden");
    };
  }, [open]);

  /* ===== Voice ===== */
  const startMic = () => {
    if (!SR) return alert("Web Speech API not supported. Try Chrome.");
    if (!recRef.current) {
      const r = new SR();
      r.lang = "en-US";
      r.interimResults = false;
      r.continuous = false;
      r.onresult = (e) => {
        const text = Array.from(e.results).map((r) => r[0].transcript).join(" ");
        setStatus(`Heard: “${text}”`);
        const parsed = parseVoiceToEvent(text);
        const id = crypto?.randomUUID?.() || String(Date.now());
        const ev = api()?.addEvent({
          id,
          title: parsed.title,
          start: parsed.start,
          end: parsed.end,
          extendedProps: { description: parsed.notes || "" },
        });
        setLastAddedId(id);
        if (ev) {
          const cal = api();
          cal.gotoDate(ev.start);
          cal.changeView("timeGridDay");
        }
      };
      r.onerror = (e) => setStatus("Voice error: " + e.error);
      r.onend = () => setMicOn(false);
      recRef.current = r;
    }
    recRef.current.start();
    setMicOn(true);
    setStatus("Listening…");
  };
  const stopMic = () => { try { recRef.current?.stop(); } catch {} setMicOn(false); };
  const toggleMic = () => (micOn ? stopMic() : startMic());

  /* ===== Gestures (MediaPipe) ===== */
  useEffect(() => {
    try {
      const Hands = window.Hands;
      const Camera = window.Camera;
      const { drawConnectors, drawLandmarks } = window;
      if (!Hands || !Camera || !drawConnectors || !drawLandmarks) {
        setFatal("MediaPipe globals not found. Check <script> tags in index.html.");
        return;
      }

      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas) return;
      const ctx = canvas.getContext("2d");

      const hands = new Hands({
        locateFile: (f) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${f}`,
      });
      hands.setOptions({
        maxNumHands: 1,
        modelComplexity: 1,
        minDetectionConfidence: 0.6,
        minTrackingConfidence: 0.6,
      });

      // gesture state
      let trail = [];
      const TRAIL_MAX = 12;
      let pinchState = "idle", pinchStart = 0;
      let palmStart = 0;

      hands.onResults((res) => {
        const w = (canvas.width = video.videoWidth || 640);
        const h = (canvas.height = video.videoHeight || 480);
        ctx.clearRect(0, 0, w, h);

        const now = performance.now();
        if (!(res.multiHandLandmarks && res.multiHandLandmarks.length)) {
          palmStart = 0;
          return;
        }
        const lm = res.multiHandLandmarks[0];

        drawConnectors(ctx, lm, Hands.HAND_CONNECTIONS, { lineWidth: 2 });
        drawLandmarks(ctx, lm, { radius: 2 });

        const P2 = (i) => ({ x: lm[i].x * w, y: lm[i].y * h });
        const idxTip = P2(8), idxPip = P2(6);
        const midTip = P2(12), midPip = P2(10);
        const ringTip = P2(16), ringPip = P2(14);
        const pinkTip = P2(20), pinkPip = P2(18);
        const thumbTip = P2(4);
        const wrist = P2(0);

        const ext = {
          index: isExtended(wrist, idxPip, idxTip),
          middle: isExtended(wrist, midPip, midTip),
          ring: isExtended(wrist, ringPip, ringTip),
          pinky: isExtended(wrist, pinkPip, pinkTip),
          thumb: dist(thumbTip, wrist) > 0.45 * dist(idxPip, wrist),
        };
        const extCount = ["thumb","index","middle","ring","pinky"].reduce((a,k)=>a+(ext[k]?1:0),0);

        /* Swipes (freehand + ✌ two-finger) */
        trail.push({ x: idxTip.x, y: idxTip.y, t: now });
        if (trail.length > TRAIL_MAX) trail.shift();
        if (trail.length >= 6) {
          const f = trail[0], l = trail[trail.length - 1];
          const dx = l.x - f.x, dy = l.y - f.y, dt = l.t - f.t;
          const speedX = dx / dt, speedY = dy / dt;

          // Two-finger swipe (index+middle only) = easier thresholds
          const twoFinger = ext.index && ext.middle && !ext.ring && !ext.pinky;
          const minDx   = twoFinger ? w * 0.12 : w * 0.25;
          const maxDy   = twoFinger ? h * 0.25 : h * 0.15;
          const minSpdX = twoFinger ? 0.25 : 0.5;

          if (now - lastGestureAt.current > COOLDOWN) {
            if (Math.abs(speedX) > minSpdX && Math.abs(dx) > minDx && Math.abs(dy) < maxDy) {
              if (speedX > 0) { api()?.next(); setStatus(twoFinger ? "✌️ ▶ next" : "Swipe ▶ next"); }
              else { api()?.prev(); setStatus(twoFinger ? "✌️ ◀ prev" : "Swipe ◀ prev"); }
              lastGestureAt.current = now; trail = [];
            } else if (!twoFinger && Math.abs(speedY) > 0.5 && Math.abs(dy) > h * 0.2) {
              // keep vertical scroll only for freehand to avoid accidental scrolls on two-finger mode
              const scroller = document.querySelector(".fc-scroller, .fc-timegrid-body");
              if (scroller) scroller.scrollTop += (speedY > 0 ? 300 : -300);
              setStatus(speedY > 0 ? "Swipe ▼ scroll" : "Swipe ▲ scroll");
              lastGestureAt.current = now; trail = [];
            }
          }
        }

        /* Pinch-hold → cycle view */
        const PINCH_PX = Math.max(40, Math.min(w, h) * 0.05);
        const pinchD = Math.hypot(idxTip.x - thumbTip.x, idxTip.y - thumbTip.y);
        if (pinchD < PINCH_PX) {
          if (pinchState === "idle") { pinchState = "closing"; pinchStart = now; }
        } else {
          if (pinchState === "closing") {
            const held = now - pinchStart;
            if (held >= HOLD_PINCH_MIN && now - lastGestureAt.current > COOLDOWN) {
              changeView(nextView(api()?.view.type));
              setStatus("Pinch hold → Change view");
              lastGestureAt.current = now;
            }
          }
          pinchState = "idle";
        }

        /* 🖐 Open-palm hold → Add dialog */
        const isOpenPalm = extCount >= 5;
        if (!open && isOpenPalm) {
          if (!palmStart) palmStart = now;
          const dwell = now - palmStart;
          setStatus(`Palm hold: ${(dwell/1000).toFixed(2)}s / ${(ADD_HOLD_MS/1000).toFixed(2)}s`);
          if (dwell >= ADD_HOLD_MS && now - lastAddAt.current > ADD_COOLDOWN) {
            openAddDialog(new Date());
            setStatus("Open palm → Add dialog");
            lastAddAt.current = now;
            lastGestureAt.current = now;
            palmStart = 0;
          }
        } else { palmStart = 0; }

        /* View shortcuts */
        if (now - lastGestureAt.current > COOLDOWN && !open) {
          if (ext.index && !ext.middle && !ext.ring && !ext.pinky) {
            changeView("timeGridDay"); setStatus("Index → Day"); lastGestureAt.current = now;
          } else if (ext.index && ext.middle && !ext.ring && !ext.pinky) {
            changeView("timeGridWeek"); setStatus("V sign → Week"); lastGestureAt.current = now;
          } else if (ext.index && ext.middle && ext.ring && !ext.pinky) {
            changeView("dayGridMonth"); setStatus("Three fingers → Month"); lastGestureAt.current = now;
          }
        }

        /* 👍 confirm (when dialog open) */
        const thumbUp = ext.thumb && thumbTip.y < Math.min(idxTip.y, midTip.y) - 20;
        if (thumbUp && open && now - lastGestureAt.current > COOLDOWN) {
          confirmAdd(); lastGestureAt.current = now;
        }

        /* 👎 delete (selected) */
        const othersFolded = !ext.index && !ext.middle && !ext.ring && !ext.pinky;
        const thumbDown = ext.thumb && thumbTip.y > Math.max(idxTip.y, midTip.y) + 20;
        if (!open && selectedEventId && thumbDown && othersFolded && now - lastGestureAt.current > COOLDOWN) {
          deleteSelected(); lastGestureAt.current = now;
        }
      });

      const cam = new Camera(video, {
        onFrame: async () => { await hands.send({ image: video }); },
        width: 640, height: 480
      });
      cam.start().then(() => setStatus("Camera ready.")).catch(err => setStatus("Camera error: " + err));
      return () => { try { cam.stop(); } catch {} };
    } catch (err) { setFatal(String(err)); }
    // eslint-disable-next-line
  }, [micOn, open, selectedEventId]);

  if (fatal) {
    return (
      <div style={{ padding: 24, color: "#fff", background: "#111" }}>
        <h2>🚨 Runtime error</h2>
        <pre style={{ whiteSpace: "pre-wrap" }}>{fatal}</pre>
      </div>
    );
  }

  return (
    <div className="app">
      {/* Top bar */}
      <div className="bar">
        <div className="brand">
          <span className="dot" />
          <h1>Gesture + Voice Calendar</h1>
          <span className="hint">
            Add: 🖐 hold · Confirm: 👍 · Delete(selected): 👎 · Views: ☝️ Day · ✌️ Week · 3️⃣ Month · 🤏 hold Cycle
          </span>
        </div>
        <div className="controls">
          <div className="liveStatus">{status}</div>
          <button onClick={toggleMic} className={`btn ${micOn ? "on" : ""}`} aria-pressed={micOn}>
            {micOn ? "🛑 Stop Voice" : "🎙️ Start Voice"}
          </button>
        </div>
      </div>

      {/* Main content */}
      <div className="wrap" ref={pageRef}>
        <div className="panel camera">
          <h2>Live</h2>
          <video ref={videoRef} playsInline muted />
          <canvas ref={canvasRef} />
        </div>

        <div className="panel">
          <FullCalendar
            ref={calRef}
            plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
            initialView="dayGridMonth"
            headerToolbar={{ left: "prev,next today", center: "title", right: "dayGridMonth,timeGridWeek,timeGridDay" }}
            selectable
            nowIndicator
            eventTimeFormat={{ hour: "numeric", minute: "2-digit", meridiem: true }}
            slotLabelFormat={{ hour: "numeric", minute: "2-digit", meridiem: true }}
            slotEventOverlap={true}
            eventContent={(arg) => {
              const wrap = document.createElement("div");
              wrap.className = "fc-force";
              if (arg.timeText) {
                const tm = document.createElement("div");
                tm.className = "fc-force-time";
                tm.textContent = arg.timeText;
                wrap.appendChild(tm);
              }
              const ttl = document.createElement("div");
              ttl.className = "fc-force-title";
              ttl.textContent = arg.event.title || "(no title)";
              wrap.appendChild(ttl);
              const notes = arg.event.extendedProps?.description;
              if (notes) {
                const nd = document.createElement("div");
                nd.className = "fc-force-notes";
                nd.textContent = notes;
                wrap.appendChild(nd);
              }
              return { domNodes: [wrap] };
            }}
            eventDidMount={(info) => {
              info.el.title =
                (info.event.title || "") +
                (info.event.extendedProps?.description ? "\n" + info.event.extendedProps.description : "");
              if (lastAddedId && info.event.id === lastAddedId) {
                const cal = calRef.current?.getApi();
                if (cal) { cal.gotoDate(info.event.start); cal.changeView("timeGridDay"); }
                setTimeout(() => {
                  info.el.classList.add("fc-last-added");
                  info.el.scrollIntoView({ block: "center", behavior: "smooth" });
                }, 0);
                setTimeout(() => setLastAddedId(null), 600);
              }
            }}
            initialEvents={[]}
            dateClick={(info) => openAddDialog(info.date)}
            eventClick={(info) => {
              setSelectedEventId(info.event.id);
              setStatus(`Selected: ${info.event.title || info.event.id} — 👎 to delete`);
            }}
          />
          {selectedEventId && (
            <div className="deletePill">
              <span>Selected event</span>
              <button className="btn danger" onClick={deleteSelected}>Delete</button>
              <button className="btn" onClick={() => setSelectedEventId(null)}>Cancel</button>
            </div>
          )}
        </div>
      </div>

      {/* Modal */}
      {open &&
        createPortal(
          <div
            className="modal"
            onClick={() => setOpen(false)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setOpen(false);
              if (e.key === "Enter") confirmAdd();
            }}
            tabIndex={-1}
            aria-modal="true"
            role="dialog"
          >
            <div className="sheet" onClick={(e) => e.stopPropagation()}>
              <h3>Add Event</h3>
              <label>
                Title
                <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Standup…" />
              </label>
              <label>
                Start
                <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
              </label>
              <label>
                End
                <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
              </label>
              <label>
                Notes
                <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </label>
              <div className="row end">
                <button className="btn" onClick={() => setOpen(false)}>Cancel</button>
                <button className="btn primary" onClick={confirmAdd}>Add</button>
              </div>
              <div className="hint">Tip: 👍 Thumbs up to confirm · Enter to add · Esc to cancel</div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

/* ===== helpers ===== */
function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function dot(a, b) { return a.x * b.x + a.y * b.y; }
function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
function isExtended(wrist, pip, tip) {
  const aw = dist(tip, wrist), bw = dist(pip, wrist);
  if (aw < bw * 1.1) return false;
  const v1 = sub(tip, pip), v2 = sub(pip, wrist);
  return dot(v1, v2) > 0;
}
function nextView(cur) {
  const views = ["dayGridMonth", "timeGridWeek", "timeGridDay"];
  const i = views.indexOf(cur || "dayGridMonth");
  return views[(i + 1) % views.length];
}
function isoLocal(date, { h, m }) {
  const d = new Date(date);
  d.setHours(h, m, 0, 0);
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 16);
}

/* ----- Smarter voice parsing with AM/PM normalization & ranges ----- */
function normalizeAmPm(str) {
  // collapse variants like "a. m.", "A.M", "p . m ." → "am"/"pm"
  return str
    .replace(/\u00A0/g, " ")                  // non-breaking spaces
    .replace(/a\s*\.?\s*m\.?/gi, "am")
    .replace(/p\s*\.?\s*m\.?/gi, "pm")
    .replace(/\s+/g, " ")                     // collapse whitespace
    .trim();
}

function parseVoiceToEvent(text) {
  const raw = normalizeAmPm(String(text));
  const lower = raw.toLowerCase();

  // date base
  const now = new Date();
  const date = new Date(now);
  if (lower.includes("tomorrow")) date.setDate(now.getDate() + 1);
  else {
    const dows = ["sunday","monday","tuesday","wednesday","thursday","friday","saturday"];
    const hit = dows.findIndex(d => lower.includes(d));
    if (hit >= 0) {
      const delta = ((hit - now.getDay() + 7) % 7) || 7;
      date.setDate(now.getDate() + delta);
    }
  }

  // range like "10 am to 11 am" / "10:15 to 11" / "10 to 11 pm"
  const range = lower.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:to|-|–)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  let startH = 9, startM = 0, endH, endM;

  if (range) {
    startH = parseInt(range[1], 10);
    startM = parseInt(range[2] || "0", 10);
    let startMer = range[3];
    endH = parseInt(range[4], 10);
    endM = parseInt(range[5] || "0", 10);
    let endMer = range[6];

    // carry meridiem if only one side specified
    if (!startMer && endMer) startMer = endMer;

    if (startMer === "pm" && startH < 12) startH += 12;
    if (startMer === "am" && startH === 12) startH = 0;
    if (endMer === "pm" && endH < 12) endH += 12;
    if (endMer === "am" && endH === 12) endH = 0;
  } else {
    // single time
    const t12 = lower.match(/(?:at|@)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/);
    const t24 = lower.match(/(?:at|@)?\s*(\d{1,2}):(\d{2})\b/);
    if (t12) {
      startH = parseInt(t12[1], 10);
      startM = parseInt(t12[2] || "0", 10);
      const mer = t12[3];
      if (mer === "pm" && startH < 12) startH += 12;
      if (mer === "am" && startH === 12) startH = 0;
    } else if (t24) {
      startH = parseInt(t24[1], 10);
      startM = parseInt(t24[2] || "0", 10);
    }
  }

  const startDate = new Date(date);
  startDate.setHours(startH, startM, 0, 0);

  let endDate;
  if (range) {
    endDate = new Date(date);
    endDate.setHours(endH, endM, 0, 0);
    if (endDate <= startDate) endDate = new Date(startDate.getTime() + 30 * 60000);
  } else {
    // duration like "for 45 minutes" / "for 2 hours"
    const dur = lower.match(/for\s+(\d{1,3})\s*(min|mins|minutes|hour|hours|hr|hrs)\b/);
    const addMs = dur
      ? (dur[2].startsWith("min") ? parseInt(dur[1], 10) * 60000 : parseInt(dur[1], 10) * 3600000)
      : 30 * 60000;
    endDate = new Date(startDate.getTime() + addMs);
  }

  const cut = raw.split(/\b(on|at|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i)[0];
  const title = (cut || "").replace(/^(add|schedule|create)\s*/i, "").trim() || "New Event";

  let notes = "";
  const idx = lower.indexOf("note");
  if (idx >= 0) notes = raw.slice(idx + 4).trim();

  return { title, start: startDate, end: endDate, notes };
}
