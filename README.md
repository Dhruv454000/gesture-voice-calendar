Gesture + Voice Calendar
========================

Overview
--------
This project is a browser-based calendar that can be controlled using mid-air hand
gestures and voice commands. It combines:

- MediaPipe Hands (via CDN) for real-time hand tracking
- Web Speech API for speech recognition
- React + Vite for the single-page app shell
- FullCalendar (day/week/month views) for the calendar UI

Main Features
-------------
- View switching with finger gestures:
  - ☝️ Index finger  → Day view
  - ✌️ V sign        → Week view
  - 🤟 Three fingers → Month view
  - Pinch-hold       → Cycle views (Month → Week → Day)
- Add event with an open-palm hold gesture, then confirm via 👍 thumbs up
- Delete selected event via 👎 thumbs down
- Voice command support for creating events, e.g.
  - "standup tomorrow from 10am to 11am"
- Custom event rendering so event titles are fully visible in time-grid view

Repository Structure
--------------------

- `index.html`
  - Entry HTML file. Loads the React bundle and includes script tags for
    MediaPipe Hands, Camera Utils, and Drawing Utils.

- `src/main.jsx`
  - React entry point. Mounts the `<App />` component into `#root`.

- `src/App.jsx`
  - Core application logic:
    - Sets up the top navigation bar, camera panel, and calendar panel.
    - Initializes FullCalendar with dayGrid, timeGrid, and interaction plugins.
    - Defines `eventContent` to ensure time, title, and notes are fully shown.
    - Manages modal dialog state for "Add Event".
    - Contains the voice-recognition setup (Web Speech API) and parsing logic
      to convert phrases like "tomorrow 10am to 11am" into start/end times.
    - Implements gesture recognition on top of MediaPipe landmarks:
      - Gesture classification (finger extended vs. folded)
      - Gesture grammar and state machine (hold durations, cooldowns)
      - Mapped actions: add event, confirm, delete, view switches, cycle views.

- `src/styles.css` (or `src/index.css` / `src/App.css`)
  - Global styles and layout:
    - Dark theme background and panel styling
    - Layout grid (camera on the left, calendar on the right)
    - Styling for the status line under the camera panel
    - Modal styling for the Add Event sheet
    - FullCalendar overrides to make event text wrap and stay readable

- `public/` (if present)
  - Static assets such as icons, screenshots, or demo images.

Key Components and Helpers
--------------------------
Inside `App.jsx`:

- Gesture-related helpers:
  - `isExtended(...)` – checks whether a finger is extended using distances and angles.
  - `P(...)`, `dist(...)`, `dot(...)`, `sub(...)` – small geometry utilities.
  - State machine variables and timers for:
    - open-palm hold (Add Event)
    - thumbs up/down
    - view-switch gestures
    - pinch-hold cycle

- Voice-related helpers:
  - `parseVoiceToEvent(text)` – parses natural language phrases, extracting:
    - Title
    - Date (today, tomorrow, weekday names)
    - Start time and end time or default duration

- Calendar interaction:
  - `api()` – convenience wrapper around `calendarRef.getApi()`.
  - `openAddDialog(baseDate)` – opens the modal seeded with a base date/time.
  - `confirmAdd()` – validates inputs and calls `api().addEvent(...)`.
  - Custom `eventDidMount` to:
    - Attach tooltips with title/notes
    - Highlight and scroll to the most recently added event

How to Run Locally
------------------
1. Install dependencies:
   - Use npm or yarn:
     - `npm install`  OR  `yarn`
2. Start the dev server:
   - `npm run dev`  OR  `yarn dev`
3. Open the URL shown in the terminal (usually `http://localhost:5173/`).

4. Allow camera and microphone access in your browser when prompted.

Notes and Limitations
---------------------
- Gesture recognition quality depends on lighting, background, and camera angle.
- The Web Speech API may mis-transcribe utterances; adjust times manually if needed.
- The project currently stores events only in memory (FullCalendar client state);
  refreshing the page will clear events unless a backend is added.