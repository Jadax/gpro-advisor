// ==UserScript==
// @name GPRO Strategy Tool
// @namespace https://gpro.net
// @version 6.48.5
// @description Fuel setup, weather analysis, car upgrade recommendations for GPRO. Author: Tushant Sharma.
// @author Tushant Sharma
// @updateURL https://raw.githubusercontent.com/Jadax/gpro-advisor/main/GPRO_Strategy_Tool.user.js
// @downloadURL https://raw.githubusercontent.com/Jadax/gpro-advisor/main/GPRO_Strategy_Tool.user.js
// @match https://www.gpro.net/gb/gpro.asp
// @match https://www.gpro.net/gb/Qualify.asp
// @match https://www.gpro.net/gb/Qualify2.asp
// @match https://www.gpro.net/gb/RaceSetup.asp
// @match https://www.gpro.net/gb/UpdateCar.asp
// @match https://www.gpro.net/gb/StaffAndFacilities.asp
// @match https://www.gpro.net/gb/DriverProfile.asp*
// @match https://www.gpro.net/gb/TrackDetails.asp*
// @match https://www.gpro.net/gb/Suppliers.asp
// @match https://www.gpro.net/gb/Testing.asp
// @match https://www.gpro.net/gb/TrainingSession.asp
// @match https://www.gpro.net/gb/AvailDrivers.asp*
// @match https://www.gpro.net/gb/AvailTechDirectors.asp*
// @match https://www.gpro.net/gb/NegotiationsOverview.asp
// @match https://www.gpro.net/gb/NegotiateSponsor.asp*
// @match https://www.gpro.net/gb/RaceAnalysis.asp*
// @match https://app.gpro.net/*
// @grant GM_xmlhttpRequest
// @grant GM_getValue
// @grant GM_setValue
// @grant GM_registerMenuCommand
// @grant GM_setClipboard
// @grant unsafeWindow
// @connect gpro.net
// @connect www.gpro.net
// @connect app.gpro.net
// @require https://raw.githubusercontent.com/Jadax/gpro-advisor/main/gpro-data.js?v=5.11.1
// @run-at document-idle
// ==/UserScript==

// GPRO Strategy Tool
// Made with ❤ by Tushant Sharma
// A comprehensive strategy tool for Grand Prix Racing Online providing
// fuel calculations, tyre strategy, car setup recommendations,
// weather analysis, and car parts wear prediction. The version lives in
// the @version tag above (Tampermonkey only auto-updates on a higher version).
//
// FILE MAP (grep a banner to jump; line numbers drift, this list doesn't):
//   STORAGE / PAGE-DATA CACHE ........ GM-value cache + stale-data resolver (getDataDomOnly)
//   PAGE DETECTION ................... detectPage() URL router
//   INLINE STYLE HELPERS ............. PALETTE / ST / mkSection / mkRow / mkRec / bars
//   WEATHER DATA EXTRACTION .......... buildLivePracticeDOM, scrapeSessionTempsFromDOM
//   WEATHER STRATEGY ................. analyzeWeather (+ raceProfile/phases), fuel plan
//                                      (computeRaceFuelPlan/buildPhaseFuelPlan), boost pick,
//                                      tyre strategy (calcTyreStrategyGapp, stopsFor)
//   CAR SETUP CALCULATOR ............. calcCarSetupSmart / calcCarSetupGappSession
//   ELITE-LEVEL SETUP HELPERS ........ calcHappyRange, margin of acceptance
//   CAR PARTS WEAR PREDICTOR ......... calcPartsWear, gappPartRaceWear (own + GAPP models)
//   RACE LOG + SELF-CALIBRATION ...... parseRaceAnalysisText, saveRaceRecord, *_Calibration,
//                                      raceReview, engineLearningStatus
//   UPDATE CAR DOM PARSER ............ parseUpdateCarDOM, cacheCarFromUpdateCar
//   CAR UPGRADE RECOMMENDER .......... analyzeCar (recommend only failing parts)
//   RENDER: QUALIFY .................. renderQualify (Q1/Q2 plans, fuel rec, risk)
//   RENDER: RACE SETUP ............... renderRaceSetup (F&T plan, boost, weather, risks)
//   RENDER: UPDATE CAR ............... renderUpdateCar
//   SETTINGS MODAL ................... showSettingsModal, renderHome triggers
//   RENDER: HOMEPAGE ................. renderHome dashboard (freshness, money plan, learning)
//   RENDER: STAFF & FACILITIES ....... renderStaff
//   AUTOPILOT ........................ publishPlan / fillForm / runFrameStep / tab run / verify
//   RENDER: RACE LOG ................. renderRaceAnalysis (RaceAnalysis.asp)
//   RENDER: TESTING .................. renderTesting, calcTestingPlan
//   RENDER: TRAINING ................. renderTraining
//   RENDER: DRIVER / TD MARKET ....... renderMarketPage, mkShortlistSection, filters, scan
//   CACHED CAR DATA .................. getCachedCarData, parseHomeMoneyDOM, contract warning
//   RENDER: DRIVER OFFER ............. renderDriverOffer (place-your-offer form)
//   INIT + SEASON OVERVIEW ........... init() router, D.seasons lookups
//   RENDER: NEGOTIATE / SPONSORS ..... renderNegotiateSponsor, renderSponsorOverview
//   RENDER: DRIVER & TD MARKET MENU .. renderMarketOverview (menu command)


(function () {
 'use strict';
 const D = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA) ? GPRO_DATA : {};

 // Every GM_xmlhttpRequest must set this - without a timeout a hung request never settles and
 // any `await` on it blocks that render path permanently.
 const NET_TIMEOUT_MS = 20000;
 const TANK_MAX = 180;
 const PART_NAMES = ['Chassis','Engine','Front Wing','Rear Wing','Underbody','Sidepods','Cooling','Gearbox','Brakes','Suspension','Electronics'];
 const PART_LVL_KEYS = ['lvlChassis','lvlEngine','lvlFWing','lvlRWing','lvlUnderbody','lvlSidepods','lvlCooling','lvlGear','lvlBrakes','lvlSusp','lvlElectronics'];
 const PART_WEAR_KEYS = ['usaChassis','usaEngine','usaFWing','usaRWing','usaUnderbody','usaSidepods','usaCooling','usaGear','usaBrakes','usaSusp','usaElectronics'];
 const PART_OPT_KEYS = ['chassisOptions','engineOptions','fWingOptions','rWingOptions','underbodyOptions','sidepodsOptions','coolingOptions','gearOptions','brakesOptions','suspOptions','electronicsOptions'];
 // Real bug fixed 2026-08-13, confirmed via a live screenshot comparison against calcCarSetupGappSession:
 // `parseInt(driver.X) || default` (used throughout this file for driver-stat reads) treats a
 // genuine 0 the same as missing data. This is common and often DESIRABLE for aggressiveness
 // specifically (Rookie/Amateur guidance explicitly wants it kept low, sometimes exactly 0) - a
 // real driver with aggressiveness=0 was getting Engine setup computed as if it were 50, a
 // consistent +15 error that vanished completely (exact match, all fields, all sessions) once
 // fixed. Use this everywhere a driver stat is read instead of the bare `parseInt(...) || def`
 // idiom - it only falls back when the value is genuinely missing/non-numeric, not when it's 0.
 function numOrDefault(v, def) { const n = parseInt(v); return Number.isFinite(n) ? n : def; }
 const FAST_WEAR = D.wearConstants?.fastWearParts || ['Chassis','Engine','Front Wing','Rear Wing','Gearbox'];
 const CRITICAL_WEAR = D.wearConstants?.critical ?? 10;
 const FAST_ALERT = D.wearConstants?.fastAlert ?? 30;
 const SLOW_ALERT = D.wearConstants?.slowAlert ?? 15;

 const COMPOUNDS = D.tyreConstants?.compounds || {
 'Extra Soft': { tyreLife: 12, speedDelta: -1.5, gripLevel: 'Very High' },
 'Soft': { tyreLife: 18, speedDelta: -0.8, gripLevel: 'High' },
 'Medium': { tyreLife: 26, speedDelta: 0, gripLevel: 'Medium' },
 'Hard': { tyreLife: 38, speedDelta: 0.5, gripLevel: 'Low' },
 'Rain': { tyreLife: 22, speedDelta: 0, gripLevel: 'Rain' },
 };
 const WEAR_MULTIPLIERS = D.tyreConstants?.wearMultipliers || {
 'Very Low': 0.67, 'Low': 0.83, 'Medium': 1.0, 'High': 1.25, 'Very High': 1.54,
 };
 const FUEL_BASE = D.tyreConstants?.fuelBase || {
 'Very Low': 1.8, 'Low': 2.0, 'Medium': 2.4, 'High': 2.8, 'Very High': 3.2,
 };

 // ============================================================
 // STORAGE
 // ============================================================
 function getLang() {
 const m = location.pathname.match(/\/(\w{2})\//);
 return m ? m[1] : 'gb';
 }
 // Use the page's own host for background page fetches (www.gpro.net vs gpro.net matters -
 // the site only reliably answers/CORS-allows the host you're actually on).
 function getApiHost() {
 return location.hostname && location.hostname.endsWith('gpro.net') ? location.hostname : 'gpro.net';
 }

 function formatTimestamp(ts) {
 if (!ts) return '—';
 const d = new Date(ts);
 return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
 }

 function formatRelativeTime(ts) {
 if (!ts) return '—';
 const diffSec = Math.max(0, (Date.now() - ts) / 1000);
 if (diffSec < 60) return 'Just now';
 const min = Math.floor(diffSec / 60);
 if (min < 60) return `${min}m ago`;
 const hr = Math.floor(min / 60);
 if (hr < 24) return `${hr}h ago`;
 const day = Math.floor(hr / 24);
 return `${day}d ago`;
 }


 function getCtr() { return parseInt(GM_getValue('gpro_ctr', '0'), 10) || 0; }
 function setCtr(v) { GM_setValue('gpro_ctr', String(parseInt(v, 10) || 0)); }

 // Severity-tagged logging - the whole file used to log everything (retries, network failures,
 // parser diagnostics) through console.log with no way to filter devtools by severity. Genuine
 // failures now go through logError; verbose parse/fallback tracing stays console.log by design.
 function logError(...args) { console.error('[GPRO]', ...args); }

 // Verbose parser/fallback tracing. Was 27 bare console.log calls firing on every page load for
 // every user; that's devtools noise nobody asked for in a shipped build, and it made real errors
 // harder to spot. Off by default - enable with `localStorage.gproDebug = '1'` (or the Tampermonkey
 // menu) when actually diagnosing a parse failure. logError stays unconditional.
 const DEBUG = (() => { try { return localStorage.getItem('gproDebug') === '1'; } catch (e) { return false; } })();
 function logDebug(...args) { if (DEBUG) console.log('[GPRO]', ...args); }

 // Money strings from GPRO are dot-thousands, e.g. "$5.902.387" - never reinvent this parse.
 function parseGproCash(str) {
 if (str == null) return 0;
 const digits = String(str).replace(/[^0-9]/g, '');
 return digits ? parseInt(digits, 10) : 0;
 }

 // ============================================================
 // PAGE-DATA CACHE
 // ============================================================
 // Long-lived page-data cache (no TTL): every successful DOM parse / background page fetch writes
 // here, so a page that can't parse something itself still has the last captured copy. The API
 // client that also used it was removed in v6.28.2 (user: "we're not using api tokens anymore").
 function getStaleData(endpoint) {
 try {
 const raw = GM_getValue('stale_api_' + endpoint, null);
 if (!raw) return null;
 return JSON.parse(raw); // { time, data }
 } catch (e) { return null; }
 }

 function setStaleData(endpoint, data) {
 try {
 GM_setValue('stale_api_' + endpoint, JSON.stringify({ time: Date.now(), data }));
 } catch (e) { /* storage full, ignore */ }
 }

 // The one data resolver: live DOM parse of the current page (persisted to the cache), else the
 // last captured copy (written by runPassiveCapture/backgroundCaptureAuxPages, marked __stale),
 // else null - so every `if (track)`/`track || {}` check keeps working. There is no API tier
 // (removed v6.28.2); a missing value means "visit that page once" (or let the background
 // capture fetch it).
 function getDataDomOnly(endpoint, domParseFn) {
 if (domParseFn) {
 let domData = null;
 try { domData = domParseFn(); } catch (e) { /* ignore, fall through */ }
 // Real bug: a successful live parse was returned to the caller but never persisted, so
 // e.g. visiting Qualify.asp (which live-parses car data via parseQualifyCarDOM) never
 // updated the stale cache the Home dashboard's freshness table reads - the dashboard kept
 // showing "Missing"/old data even right after a page that visibly had fresh data on it.
 // Persist every successful live parse here, same as passive capture does, so any page with
 // a working domParseFn also doubles as a capture point for the dashboard/other pages.
 if (domData) { setStaleData(endpoint, domData); return domData; }
 }
 const stale = getStaleData(endpoint);
 if (stale) {
 return Object.assign({}, stale.data, { __stale: true, __staleTime: stale.time });
 }
 return null;
 }

 // ============================================================
 // STAFF/TD INFO (for gapp.pitTimeCalc - see calcTyreStrategyGapp)
 // Field names confirmed 2026-07-19 against gpro-public-api.yml (official OpenAPI spec, sitting in
 // repo root unreferenced until now - always check it before guessing a new field/endpoint name).
 // Staff concentration/stress live on /StaffAndFacilities (`concentration`, `stressHandling`), NOT
 // on /Office as previously guessed - `office` only has `tdId`. TD endpoint is `/TDProfile`, not
 // `/TechDProfile` (previous guess, silently 404'd - never triggered in practice since Amateur can't
 // sign a TD at all, so `tdId` was always empty and this branch never ran).
 // ============================================================
 function buildStaffTdInfo(staff) {
 if (!staff) return null;
 const staffConcentration = parseInt(staff && staff.concentration) || 0;
 const staffStress = parseInt(staff && staff.stressHandling) || 0;
 let tdExperience = 0, tdPitCoordination = 0, hasTd = false;
 // TD profile cached from the home page's TDProfile.asp link (backgroundCaptureAuxPages) - no
 // TD link there means no TD signed, so nothing gets cached. TDs only exist from Pro up.
 const td = getDataDomOnly('/TDProfile');
 if (td) {
 tdExperience = parseInt(td.experience) || 0;
 tdPitCoordination = parseInt(td.pitCoord) || 0;
 hasTd = true;
 }
 return { staffConcentration, staffStress, tdExperience, tdPitCoordination, hasTd };
 }

 // ============================================================
 // PAGE DETECTION
 // ============================================================
 function detectPage() {
 const h = location.href;
 if (h.includes('gpro.asp') && !h.includes('Qualify') && !h.includes('RaceSetup') && !h.includes('UpdateCar') && !h.includes('StaffAnd')) return 'home';
 if (h.includes('Qualify.asp') && !h.includes('Qualify2')) return 'qualify1';
 if (h.includes('Qualify2.asp')) return 'qualify2';
 if (h.includes('RaceSetup.asp')) return 'raceSetup';
 if (h.includes('UpdateCar.asp')) return 'updateCar';
 if (h.includes('StaffAndFacilities.asp')) return 'staff';
if (h.includes('TrainingSession.asp')) return 'training';
  if (h.includes('Testing.asp')) return 'testing';
  if (h.includes('AvailDrivers.asp')) return 'marketDrivers';
 if (h.includes('AvailTechDirectors.asp')) return 'marketTDs';
  if (h.includes('NegotiationsOverview.asp')) return 'negotiations';
  if (h.includes('NegotiateSponsor.asp')) return 'negotiateSponsor';
  if (h.includes('DriverProfile.asp')) return 'driverOffer';
  if (h.includes('RaceAnalysis.asp')) return 'raceAnalysis';
  return null;
 }

 // ============================================================
 // INLINE STYLE HELPERS
 // ============================================================
 // ============================================================
 // VISUAL REFRESH (2026-07-29) — warmer, softer, snappier chrome around the same semantic
 // verdict colors (good/warn/bad/info) used in hundreds of call sites throughout this file.
 // Deliberately NOT touching those hues here - only the structural "chrome" (panel/header/
 // section/row/bar styling), which is fully centralized through ST/mkSection/mkRow/mkRec/
 // mkInlineBar, so this one edit reaches every rendered panel without needing to touch
 // each render* function individually.
 // ============================================================
 const PALETTE = {
 bg: '#12151d', // panel background - warm-neutral near-black, softer than flat slate
 bgCard: '#1a1f2b', // section "card" background, one step lighter than the panel
 bgCardHover: '#20263480',
 border: '#262c3b',
 borderSoft: '#1f2430',
 text: '#e9ebf2', // warm off-white, easier on the eyes than pure white
 textDim: '#9aa3b8',
 textMuted: '#6b7386',
 accent: '#5aa3f5', // primary blue accent (kept close to gpro.net's own brand blue)
 accentSoft: '#5aa3f533',
 warm: '#f5b942', // warm amber highlight, used sparingly for a friendly touch
 };

 // Injects one shared <style> block (scrollbar, transitions, hover states, keyframes) so the
 // hundreds of inline `style="..."` attributes throughout this file don't each need their own
 // hover/transition rules. Idempotent - safe to call on every createPanel().
 function injectGlobalStyles() {
 if (document.getElementById('gpro-global-style')) return;
 const style = document.createElement('style');
 style.id = 'gpro-global-style';
 style.textContent = `
 @keyframes gpro-fade-in { from { opacity:0; transform:translateY(-4px) scale(0.99); } to { opacity:1; transform:translateY(0) scale(1); } }
 #gpro-panel { animation: gpro-fade-in 0.18s ease-out; }
 #gpro-panel * { box-sizing:border-box; }
 #gpro-panel ::-webkit-scrollbar { width:8px; height:8px; }
 #gpro-panel ::-webkit-scrollbar-track { background:transparent; }
 #gpro-panel ::-webkit-scrollbar-thumb { background:${PALETTE.border}; border-radius:8px; }
 #gpro-panel ::-webkit-scrollbar-thumb:hover { background:${PALETTE.accent}77; }
 #gpro-panel .gpro-card { background:${PALETTE.bgCard}; border:1px solid ${PALETTE.borderSoft}; border-radius:10px; padding:9px 11px; margin-bottom:10px; transition:border-color 0.15s ease, transform 0.15s ease; }
 #gpro-panel .gpro-icon-btn { cursor:pointer; color:${PALETTE.textDim}; border-radius:6px; padding:2px 6px; line-height:1; transition:background 0.15s ease, color 0.15s ease; }
 #gpro-panel .gpro-icon-btn:hover { background:#ffffff14; color:${PALETTE.text}; }
 #gpro-panel button { transition:filter 0.15s ease, transform 0.1s ease, opacity 0.15s ease; }
 #gpro-panel button:hover:not(:disabled) { filter:brightness(1.12); }
 #gpro-panel button:active:not(:disabled) { transform:translateY(1px); }
 #gpro-panel button:disabled { opacity:0.55; cursor:not-allowed; }
 #gpro-panel a { transition:color 0.15s ease; }
 #gpro-panel [data-jump-to] { transition:transform 0.12s ease, filter 0.12s ease; }
 #gpro-panel [data-jump-to]:hover { transform:translateY(-1px); filter:brightness(1.15); }
 #gpro-panel details summary { transition:color 0.15s ease; }
 #gpro-panel table tr:hover td { background:#ffffff08; }
 `;
 document.head.appendChild(style);
 }

 const ST = {
 panel: `position:fixed;top:50px;right:10px;z-index:99999;width:370px;max-height:88vh;overflow-y:auto;background:${PALETTE.bg};color:${PALETTE.text};border-radius:14px;box-shadow:0 20px 50px -12px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.05);font-family:-apple-system,system-ui,"Segoe UI",sans-serif;font-size:12px;line-height:1.55;transition:max-height 0.25s ease;-webkit-font-smoothing:antialiased;`,
 header: `background:linear-gradient(135deg,#1d3a5f,#0d1420);padding:11px 14px;border-radius:14px 14px 0 0;display:flex;justify-content:space-between;align-items:center;cursor:move;user-select:none;border-bottom:2px solid ${PALETTE.warm}55;`,
 headerH3: `margin:0;font-size:14px;color:${PALETTE.text};font-weight:700;letter-spacing:0.2px;`,
 closeBtn: `cursor:pointer;color:${PALETTE.textDim};font-size:20px;padding:0 4px;line-height:1;`,
 body: 'padding:12px;',
 section: 'margin-bottom:12px;',
 sectionTitle: `font-size:11px;font-weight:700;color:${PALETTE.accent};text-transform:uppercase;letter-spacing:0.7px;padding-left:8px;margin-bottom:8px;border-left:3px solid ${PALETTE.accent};`,
 row: 'display:flex;justify-content:space-between;align-items:baseline;padding:3px 0;',
 label: `color:${PALETTE.textDim};`,
 value: `color:${PALETTE.text};font-weight:600;`,
 rec: 'padding:7px 11px;margin:5px 0;border-radius:8px;font-size:11px;border-left:3px solid;line-height:1.5;',
 barOuter: `height:12px;background:${PALETTE.borderSoft};border-radius:7px;overflow:hidden;margin:3px 0;`,
 partRow: `display:flex;align-items:center;gap:4px;padding:5px 0;border-bottom:1px solid ${PALETTE.borderSoft};`,
 wearBar: `height:6px;background:${PALETTE.borderSoft};border-radius:3px;overflow:hidden;`,
 loading: `text-align:center;padding:30px;color:${PALETTE.textMuted};`,
 };

 // Semantic verdict colors - single source of truth. These carry MEANING (used at hundreds of
 // call sites), unlike PALETTE's chrome colors; don't re-declare them inline or change the hues
 // casually. Was duplicated verbatim in mkRec and mkDecisionBoard until 2026-07-29.
 const VERDICT = { good: '#10b981', warn: '#f59e0b', bad: '#ef4444', info: '#3b82f6' };

 // Escapes text before it goes into an innerHTML template. Everything this tool renders is built
 // by string-concatenating into innerHTML, and some of those strings are SCRAPED off gpro.net
 // pages (driver/TD names from market listings, track names, sponsor text). Those are
 // game-generated today so there's no known live injection path, but nothing structurally
 // prevents one: a scraped string containing markup would be re-parsed as HTML on insertion.
 // Use this for any value that originates from scraped page content rather than from our own code.
 function esc(v) {
 if (v === null || v === undefined) return '';
 return String(v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
 }

 function mkRec(text, type) {
 const colors = VERDICT;
 const c = colors[type] || colors.info;
 return `<div style="${ST.rec}border-color:${c};background:${c}14;">${text}</div>`;
 }

 // Small non-blocking badge shown when one or more inputs fell back to stale cached data
 // (e.g. token expired). Silent by design - doesn't interrupt the panel, just discloses it.
 function mkStaleBanner(...sources) {
 const stale = sources.filter(s => s && s.__stale);
 if (stale.length === 0) return '';
 const oldest = Math.min(...stale.map(s => s.__staleTime));
 return `<div style="font-size:9px;color:#f59e0b;background:#f59e0b11;border-left:3px solid #f59e0b;padding:4px 8px;margin-bottom:8px;border-radius:0 4px 4px 0;">🟡 Using cached data from ${formatTimestamp(oldest)} — fresh data will load on next page visit.</div>`;
 }

 function mkRow(label, value) {
 return `<div style="${ST.row}"><span style="${ST.label}">${label}</span><span style="${ST.value}">${value}</span></div>`;
 }

 // Tiny inline bar for season overview tables - renders a coloured bar proportional to value (0-1)
 function mkInlineBar(ratio, color, widthPx) {
 const w = widthPx || 26;
 return `<span style="display:inline-block;width:${w}px;height:4px;background:${PALETTE.borderSoft};border-radius:3px;overflow:hidden;vertical-align:middle;margin-right:3px;"><span style="display:block;height:100%;width:${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%;background:${color};border-radius:3px;transition:width 0.3s ease;"></span></span>`;
 }

 // Which model actually drove this tyre recommendation - priority is per-track formula >
 // calibrated data (fallback only, not ground truth) > generic own formula.
 function mkTyreSourceNote(tyre) {
 if (!tyre || !tyre.source) return '';
 const label = tyre.source === 'gapp' ? 'per-track formula'
 : tyre.source === 'calibrated' ? 'calibrated data (no per-track data - calibrated fallback)'
 : 'generic formula (no per-track data available)';
 let html = `<div style="font-size:9px;color:#60a5fa;margin-top:2px;">Recommendation source: ${label}</div>`;
 if (tyre.supplierFactorUnknown) {
 html += `<div style="font-size:9px;color:#f59e0b;margin-top:2px;">Tyre supplier "${tyre.supplierFactorUnknown}" has no verified wear/compound factor data yet - using the less-precise fallback above instead of the per-track formula.</div>`;
 }
 if (tyre.calibratedDivergence && tyre.calibratedDivergence.length) {
 html += `<div style="font-size:9px;color:#f59e0b;margin-top:2px;">Per-track vs calibrated model disagree on stop count - ${tyre.calibratedDivergence.join('; ')}</div>`;
 }
 return html;
 }

 // Shared weather-forecast section, used by both renderQualify and renderRaceSetup.
 // rainLabel/showAvg let each call site keep its existing summary-line wording.
 // Real bug/trim 2026-08-13 (explicit user request, Q1/Q2 and Race Setup all named): the raw
 // per-segment breakdown (temp/rain% per quarter, with bars) was "not needed publicly... probably
 // better used internally by you" - same "UI stays copy-paste-simple" precedent as other advisors.
 // `analyze.segs` is still fully computed and drives the one-line verdict below (and everything
 // downstream that reads `analyze` directly) - only the raw segment table is gone.
 function mkWeatherForecastSection(analyze, opts) {
 if (!analyze) return '';
 opts = opts || {};
 const rainLabel = opts.rainLabel || 'RAIN PLAN';
 const avgSuffix = opts.showAvg === false ? '' : ` | Avg: ${analyze.avgTemp.toFixed(0)}°C`;
 return mkSection('Weather Forecast',
 mkRec(`${analyze.commitRain ? rainLabel : 'DRY PLAN'} - Max rain: ${analyze.maxRain}%${avgSuffix}`, analyze.commitRain ? 'bad' : 'good'), opts.id);
 }

 // Wing split ("gadget" calculator from our toolset, ): half
 // the Front/Rear wing gap. Recovered from the already-computed setup values rather than
 // recomputing gapp's internal wingSplit term separately, so it can never disagree with the
 // Front/Rear numbers actually shown in the table above it.
 function wingSplitLabel(setupSession) {
 if (!setupSession) return '';
 const fw = setupSession['Front Wing'], rw = setupSession['Rear Wing'];
 if (fw == null || rw == null) return '';
 const split = Math.round((fw - rw) / 2);
 return `<div style="font-size:9px;color:#6b7280;margin-top:2px;">Wing split: ${split >= 0 ? '+' : ''}${split} (FW ${fw} / RW ${rw})</div>`;
 }

 // "Happy range" (our toolset gadget, ): how far the submitted setup can
 // drift from the ideal before performance suffers - wider for a more technically skilled driver.
 // calcHappyRange() was computed but never actually rendered anywhere (found during the same
 // 2026-07-19 dead-code audit that found calcDowngradeWear/getUpgradeCost/mkBar orphaned) despite
 // being a real, distinct calculation from calcMarginOfAcceptance (a single overall number) - this
 // is the per-part tolerance width. Shown as a compact reference line, not per-part in the table,
 // to avoid a wall of extra numbers next to the setup itself.
 function mkHappyRangeLabel(driver) {
 const hr = calcHappyRange(driver);
 if (!hr) return '';
 const ma = calcMarginOfAcceptance(driver);
 const maLabel = ma !== null ? ` MA=${ma}` : '';
 return `<div style="font-size:9px;color:#6b7280;margin-top:2px;">Happy range (acceptable deviation): Wings ±${hr['Front Wing']}, Other ±${hr['Engine']}${maLabel} - smaller = more precise setup needed (driven by driver experience/tech insight).</div>`;
 }

 // Shared car-setup table, used by both renderQualify (1 column: whichever session is active) and
 // renderRaceSetup (3 columns: Q1/Q2/Race) - was two near-identical hand-built HTML strings
 // (initial render + in-place-update-on-weather-change, x2 pages = 4 copies of this markup).
 // columns: [{ key: 'Q1', label: 'Q1 (25°C ☀️)', highlight?: bool }, ...] - key indexes into
 // setup[key][part]; highlight bolds/greens that column (Qualify's single column, RaceSetup's
 // Race column).
 function mkSetupTableInner(setup, columns) {
 let t = `<table style="width:100%;border-collapse:collapse;font-size:10px;">`;
 t += `<tr style="color:#60a5fa;font-weight:700;"><td style="padding:3px;">Part</td>`;
 columns.forEach(c => { t += `<td>${c.label}</td>`; });
 t += `</tr>`;
 SETUP_PARTS.forEach(part => {
 t += `<tr><td style="padding:3px;color:#d1d5db;">${part}</td>`;
 columns.forEach(c => {
 const style = c.highlight ? 'text-align:center;color:#10b981;font-weight:700;' : 'text-align:center;color:#f9fafb;';
 t += `<td style="${style}">${setup[c.key] ? setup[c.key][part] : '?'}</td>`;
 });
 t += `</tr>`;
 });
 t += `</table>`;
 return t;
 }

 // Shared clipboard-copy button wiring: flashes "✓ Copied!" then reverts, falls back to alert()
 // if GM_setClipboard is unavailable/fails. Was reimplemented separately per render page.
 // idleLabel: string shown after the "✓ Copied!" flash reverts. Pass null/omit to restore the
 // button's own original innerHTML instead (renderRaceSetup's three buttons each need their own
 // original label back, not a shared one). flashBg: optional background color applied during the
 // flash (reverted alongside the label).
 function wireCopyButton(btn, getText, idleLabel, flashBg) {
 if (!btn) return;
 btn.addEventListener('click', () => {
 const str = getText();
 if (!str) return;
 const restoreLabel = idleLabel != null ? idleLabel : btn.innerHTML;
 const origBg = btn.style.background;
 try {
 GM_setClipboard(str);
 btn.innerHTML = '✓ Copied!';
 if (flashBg) btn.style.background = flashBg;
 setTimeout(() => { btn.innerHTML = restoreLabel; if (flashBg) btn.style.background = origBg; }, 1500);
 } catch (e) {
 alert('Copy failed: ' + e.message + '\n\n' + str);
 }
 });
 }

 function mkSection(title, content, id) {
 return `<div${id ? ` id="${id}"` : ''} class="gpro-card" style="${ST.section}"><div style="${ST.sectionTitle}">${title}</div>${content}</div>`;
 }

 // Decision-summary board (following the pattern of our Cockpit, ): one
 // verdict tile per section, click-to-jump. tiles: [{ id, label, verdict, tone }] where tone is
 // 'good'/'warn'/'bad'/'info' (matches mkRec's palette) and id matches the target mkSection's id.
 function mkDecisionBoard(tiles) {
 const present = tiles.filter(t => t && t.verdict);
 if (!present.length) return '';
 const colors = VERDICT;
 const cells = present.map(t => `<div data-jump-to="${t.id}" style="cursor:pointer;flex:1;min-width:90px;background:${colors[t.tone] || colors.info}14;border:1px solid ${colors[t.tone] || colors.info}44;border-radius:9px;padding:7px 9px;">
 <div style="font-size:9px;color:${PALETTE.textDim};text-transform:uppercase;letter-spacing:.03em;">${t.label}</div>
 <div style="font-size:11px;color:${colors[t.tone] || colors.info};font-weight:700;margin-top:2px;">${t.verdict}</div>
 </div>`).join('');
 return `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">${cells}</div>`;
 }

 // Wires click-to-jump for a decision board rendered into `h` - call after body(h).
 function wireDecisionBoard() {
 document.querySelectorAll('[data-jump-to]').forEach(el => {
 el.addEventListener('click', () => {
 const target = document.getElementById(el.getAttribute('data-jump-to'));
 if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
 });
 });
 }

 // ============================================================
 // WEATHER DATA EXTRACTION (DOM parse + legacy snapshot formats)
 // ============================================================
 function extractWeather(practice) {
 if (!practice) return null;
 // Try practice.weather first
 if (practice.weather && typeof practice.weather === 'object') {
 // Check it has actual weather fields
 if (practice.weather.raceQ1TempLow !== undefined || practice.weather.raceQ1RainPLow !== undefined) {
 return practice.weather;
 }
 }
 // Try practice itself (weather fields may be at top level)
 if (practice.raceQ1TempLow !== undefined || practice.raceQ1RainPLow !== undefined) {
 return practice;
 }
 // Try practice.forecast
 if (practice.forecast && typeof practice.forecast === 'object') {
 return practice.forecast;
 }
 // Try nested weather under race setup
 if (practice.raceSetup && practice.raceSetup.weather) {
 return practice.raceSetup.weather;
 }
 return null;
 }

 // The API only exposes the 4 race-forecast segments (raceQ1..raceQ4) - it has no field for the
 // page's single-value "Practice/Qualify 1" and "Qualify 2/Race start" temp boxes. GAPP's own
 // reference implementation (calcs.py) gets these by scraping the DOM directly: the text next to
 // `img[name="WeatherQ"]` is the Practice/Q1 temp, `img[name="WeatherR"]` is Q2/race-start. Do the
 // same here so our Q1/Q2 setup temps match GAPP (and the real page) exactly instead of being
 // approximated from segment 1's range.
 function scrapeSessionTempsFromDOM() {
 try {
 let q1 = null, q2 = null, q1Rain = null, q2Rain = null;

 // Strategy 1: Standard name-based selectors (Qualify.asp / Qualify2.asp / RaceSetup.asp)
 const imgs = document.querySelectorAll('img[name="WeatherQ"], img[name="WeatherR"]');
 logDebug(`[GPRO][DOM weather] strategy 1: found ${imgs.length} named weather imgs`);
 imgs.forEach((img) => {
 const name = img.getAttribute('name');
 const alt = (img.getAttribute('alt') || '').toLowerCase();
 const isRain = /rain/i.test(alt);
 // GPRO's widget is COLUMN-BOXES: each session (Q1 left, Q2/Race-start right) is one cell whose
 // stacked rows read "Partially Cloudy / Temp: 16°C / Humidity: 22%", icon inside the box. The
 // box holding both `img.closest('td')` and matching `Temp:` for THAT icon is its own cell — scan
 // it first. (Scanning sibling tds in the row picks the FIRST "Temp:" in the row, i.e. Q1's, for
 // the Q2 icon too — real bug.) Last resort: rank-match single-value "Temp:" cells by horizontal
 // order so the kth-leftmost temp maps to the kth-leftmost named icon.
 let temp = null;
 const ownTd = img.closest('td');
 if (ownTd) {
 const m = (ownTd.textContent || '').match(/Temp:\s*(-?\d+)/);
 if (m) temp = parseInt(m[1]);
 }
 if (temp === null) {
 const parent = img.parentElement;
 const m = parent && (parent.textContent || '').match(/Temp:\s*(-?\d+)/);
 if (m) temp = parseInt(m[1]);
 }
 if (temp === null) {
 const table = img.closest('table');
 if (table) {
 // Exclude the 4-segment forecast's range cells ("Temp: 16°-20°") which share the "Temp:"
 // prefix but are not single widget temps.
 const tempCells = [];
 table.querySelectorAll('td').forEach(td => {
 const txt = (td.textContent || '');
 if (/Temp:\s*-?\d+°\s*-/.test(txt)) return; // forecast range "Temp: 16°-20°" — skip
 const m = txt.match(/Temp:\s*(-?\d+)/);
 if (m) {
 const r = td.getBoundingClientRect();
 tempCells.push({ v: parseInt(m[1]), cx: r.left + r.width / 2 });
 }
 });
 tempCells.sort((a, b) => a.cx - b.cx);
 const namedImgs = Array.from(document.querySelectorAll('img[name="WeatherQ"], img[name="WeatherR"]'))
 .map(i => ({ el: i, cx: i.getBoundingClientRect().left + i.getBoundingClientRect().width / 2 }))
 .sort((a, b) => a.cx - b.cx);
 const idx = namedImgs.findIndex(o => o.el === img);
 if (idx >= 0 && idx < tempCells.length) temp = tempCells[idx].v;
 }
 }
 if (name === 'WeatherQ') { q1 = temp; q1Rain = isRain; }
 else if (name === 'WeatherR') { q2 = temp; q2Rain = isRain; }
 logDebug(`[GPRO][DOM weather] ${name}: alt="${alt}", temp=${temp}, isRain=${isRain}`);
 });

 // Strategy 2: Find weather imgs by src/alt pattern, walk up to row for temp + rain state
 if (q1Rain === null && q2Rain === null) {
 const altImgs = document.querySelectorAll('img[src*="weather"], img[src*="Weather"], img[alt*="Rain"], img[alt*="rain"], img[alt*="Cloudy"], img[alt*="cloudy"], img[alt*="Sun"], img[alt*="sun"]');
 logDebug(`[GPRO][DOM weather] strategy 2: found ${altImgs.length} weather-related imgs`);
 const pageMid = window.innerWidth / 2;
 altImgs.forEach(img => {
 const rect = img.getBoundingClientRect();
 const alt = (img.getAttribute('alt') || '').toLowerCase();
 const src = (img.getAttribute('src') || '').toLowerCase();
 const isRain = /rain|snow/i.test(alt) || /rain|snow/i.test(src);
 const row = img.closest('tr');
 const cells = row ? row.querySelectorAll('td') : [];
 let temp = null;
 cells.forEach(td => {
 const m = (td.textContent || '').match(/Temp:\s*(-?\d+)/);
 if (m) temp = parseInt(m[1]);
 });
 const isLeft = rect.left < pageMid;
 if (isLeft && q1Rain === null) { q1 = temp; q1Rain = isRain; }
 else if (!isLeft && q2Rain === null) { q2 = temp; q2Rain = isRain; }
 logDebug(`[GPRO][DOM weather] altImg: left=${isLeft}, alt="${alt}", src="${src.substring(0,40)}", temp=${temp}, isRain=${isRain}`);
 });
 }

 // Strategy 3: Scan ALL imgs — check src for any weather-related path segments
 if (q1Rain === null && q2Rain === null) {
 logDebug(`[GPRO][DOM weather] strategy 3: scanning all ${document.querySelectorAll('img').length} imgs`);
 document.querySelectorAll('img').forEach((img, i) => {
 const src = (img.getAttribute('src') || '').toLowerCase();
 const alt = (img.getAttribute('alt') || '').toLowerCase();
 // Broad match: any image that could be a weather icon
 if (src.includes('rain') || src.includes('cloud') || src.includes('sun') || src.includes('weather') || src.includes('snow') || src.includes('drizzle') || src.includes('overcast') || src.includes('shower') || alt.includes('rain') || alt.includes('cloud') || alt.includes('sun') || alt.includes('snow')) {
 const row = img.closest('tr');
 const cells = row ? row.querySelectorAll('td') : [];
 let temp = null;
 cells.forEach(td => {
 const m = (td.textContent || '').match(/Temp:\s*(-?\d+)/);
 if (m) temp = parseInt(m[1]);
 });
 const isRain = /rain|snow|drizzle|shower/i.test(src) || /rain|snow|drizzle|shower/i.test(alt);
 const rect = img.getBoundingClientRect();
 const isLeft = rect.left < window.innerWidth / 2;
 logDebug(`[GPRO][DOM weather] strategy 3: img[${i}] src="${src.substring(0,50)}", alt="${alt}", temp=${temp}, isRain=${isRain}, left=${isLeft}`);
 if (isLeft && q1Rain === null) { q1 = temp; q1Rain = isRain; }
 else if (!isLeft && q2Rain === null) { q2 = temp; q2Rain = isRain; }
 }
 });
 }

 // Strategy 4: Parse rain probability text from forecast table — always present on page
 // Look for "Rain probability: X%-Y%" or "Rain probability: X%" in td cells
 // The FIRST match is segment 1 (race start), which tells us the starting condition.
 if (q1Rain === null && q2Rain === null) {
 const allCells = document.querySelectorAll('td');
 let firstRainProb = null;
 let rainProbCount = 0;
 allCells.forEach(td => {
 const t = (td.textContent || '').trim();
 // Match "Rain probability: 5%-10%" or "Rain probability: 52%" or "Rain probability: 0%"
 const m = t.match(/Rain probability:\s*(\d+)(?:\s*%\s*-\s*(\d+))?\s*%/);
 if (m) {
 const low = parseInt(m[1]);
 const high = m[2] ? parseInt(m[2]) : low;
 const maxProb = Math.max(low, high);
 rainProbCount++;
 if (firstRainProb === null) firstRainProb = maxProb;
 logDebug(`[GPRO][DOM weather] strategy 4: rain prob segment ${rainProbCount} = ${maxProb}% (text: "${t.substring(0,40)}")`);
 }
 });
 if (firstRainProb !== null) {
 logDebug(`[GPRO][DOM weather] strategy 4: first segment rain probability = ${firstRainProb}%`);
 }
 }

 // Strategy 5: Look for the weather icon image by examining ALL images for GPRO-specific naming
 if (q1Rain === null && q2Rain === null) {
 logDebug(`[GPRO][DOM weather] strategy 5: checking all imgs for name attrs`);
 document.querySelectorAll('img').forEach((img, i) => {
 const name = (img.getAttribute('name') || '').toLowerCase();
 if (name.includes('weather') || name.includes('weath')) {
 const alt = (img.getAttribute('alt') || '').toLowerCase();
 const src = (img.getAttribute('src') || '').toLowerCase();
 const isRain = /rain|snow/i.test(alt) || /rain|snow/i.test(src);
 const rect = img.getBoundingClientRect();
 const isLeft = rect.left < window.innerWidth / 2;
 logDebug(`[GPRO][DOM weather] strategy 5: img[${i}] name="${name}", alt="${alt}", src="${src.substring(0,40)}", isRain=${isRain}, left=${isLeft}`);
 if (isLeft && q1Rain === null) { q1Rain = isRain; }
 else if (!isLeft && q2Rain === null) { q2Rain = isRain; }
 }
 });
 }

 const result = (q1 !== null || q2 !== null || q1Rain !== null || q2Rain !== null) ? { q1, q2, q1Rain, q2Rain } : null;
 logDebug(`[GPRO][DOM weather] final result: ${JSON.stringify(result)}`);
 return result;
 } catch (e) { logDebug(`[GPRO][DOM weather] error: ${e.message}`); return null; }
 }

 // ============================================================
 // PASSIVE PAGE CAPTURE - DriverProfile.asp / TrackDetails.asp / Suppliers.asp aren't advisor pages
 // (no panel shown there), but visiting them is a free chance to grab real page data and stash it
 // in the long-lived page-data cache, so the advisor pages have it later. Capture happens silently
 // whenever the user happens to browse there (and backgroundCaptureAuxPages fetches them too).
 // ============================================================
 function parseDriverProfileDOM(root) {
 root = root || document;
 try {
 const num = (id) => {
 const el = root.getElementById(id);
 if (!el) return null;
 const v = parseInt((el.textContent || '').replace(/[^\d]/g, ''));
 return isNaN(v) ? null : v;
 };
 const conc = num('Conc'), talent = num('Talent'), aggr = num('Aggr'), experience = num('Experience'),
 techI = num('TechI'), stamina = num('Stamina'), charisma = num('Charisma'), motivation = num('Motivation');
 if (conc === null && talent === null && experience === null) return null;
 let weight = null, reputation = null, age = null, overall = null;
 root.querySelectorAll('th').forEach((th) => {
 if (/Weight\(kg\)/i.test(th.textContent)) {
 const td = th.parentElement.querySelector('td');
 if (td) weight = parseInt((td.textContent || '').replace(/[^\d]/g, '')) || null;
 } else if (/^Age/i.test(th.textContent.trim())) {
 // v6.46.2: Age (skills decline from 35) and Overall for the "current driver vs target league"
 // comparison on the market page - same <th>-label/no-id pattern as Weight/Reputation.
 const td = th.parentElement.querySelector('td');
 if (td) age = parseInt((td.textContent || '').replace(/[^\d]/g, '')) || null;
 } else if (/^Overall/i.test(th.textContent.trim())) {
 const td = th.parentElement.querySelector('td');
 if (td) overall = parseInt((td.textContent || '').replace(/[^\d]/g, '')) || null;

 } else if (/^Reputation/i.test(th.textContent.trim())) {
 // Added 2026-08-11 for the market custom-filter bar (matches GPRO's own Supporter-only
 // "Rep" filter column) - same "<th> label, no id" pattern as Weight above, confirmed in
 // docs/page-structures.md against both DriverProfile.asp and TrainingSession.asp.
 const td = th.parentElement.querySelector('td');
 if (td) reputation = parseInt((td.textContent || '').replace(/[^\d]/g, '')) || null;
 }
 });
  const h1 = root.querySelector('h1.block');
  const driverName = h1 ? h1.textContent.replace(/Driver profile:/i, '').trim() : '';
  return { concentration: conc, talent, aggressiveness: aggr, experience, techInsight: techI, stamina, charisma, motivation, weight, reputation, age, overall, driverName };
  } catch (e) { return null; }
  }

  // Parser for the "Place your offer" contract form on DriverProfile.asp (only present when the
  // driver is a free agent you can bid on). Reads the game's own validation values directly:
  //   1) the driver's asking salary from the submit button's `SubmitForm(<ask>)` onclick
  //   2) the manager's cash from the hidden `managersCash` field - it caps every bonus
  //   3) the current per-field values already in the form
  //   4) the live "Current offer cost" and "Next offer cost increment in" counter
  //   5) how many competing managers have already placed offers (and their group codes)
  // Returns null if there's no offer form on the page (e.g. driver already under your contract).
  function parseDriverOfferDOM(root) {
  root = root || document;
  try {
  const form = root.querySelector('form[name="formOffer"]');
  if (!form) return null;
  const val = (name) => {
  const el = form.querySelector(`input[name="${name}"]`);
  return el ? (el.value || '') : '';
  };
  const submitBtn = form.querySelector('input[name="OfferContract"]');
  let ask = null;
  if (submitBtn) {
  const m = (submitBtn.getAttribute('onclick') || '').match(/SubmitForm\((\d+)\)/);
  if (m) ask = parseInt(m[1], 10);
  }
  if (ask == null) ask = parseInt(val('SalaryRace')) || null;
  const cash = parseGproCash(val('managersCash'));
  const visSel = form.querySelector('select[name="slVisibility"]');
  const visibility = visSel && visSel.selectedIndex >= 0 ? (visSel.options[visSel.selectedIndex].textContent || '').trim() : '';
  const champDisabled = (() => { const c = form.querySelector('input[name="BonusChamp"]'); return c ? !!c.disabled : true; })();
  const costEl = root.getElementById('snOfferCost');
  const offerCostText = costEl ? (costEl.textContent || '').trim() : '';
  const offerCost = parseGproCash(offerCostText);
  const timerEl = root.getElementById('dvTimeRemainig');
  const timerText = timerEl ? (timerEl.textContent || '').trim() : '';
  // Competing offers: "Total offers: N" + the "Offers from" list (manager + group code like R149).
  let totalOffers = 0;
  Array.from(root.querySelectorAll('p, div')).forEach((el) => {
  const m = (el.textContent || '').match(/Total offers:\s*(\d+)/i);
  if (m && parseInt(m[1]) > totalOffers) totalOffers = parseInt(m[1]);
  });
  const groupCodes = [];
  let scans = 0;
  Array.from(root.querySelectorAll('td')).forEach((td) => {
  if (scans > 60) return;
  const t = (td.textContent || '').replace(/\s+/g, '').trim();
  if (/^(R|A|P|M|E)\d+$/.test(t)) { scans++; if (!groupCodes.includes(t)) groupCodes.push(t); }
  });
  const current = {
  salary: parseGproCash(val('SalaryRace')),
  signFee: parseGproCash(val('SignFee')),
  bonusWin: parseGproCash(val('BonusRace')),
  bonusPodium: parseGproCash(val('BonusPodium')),
  bonusPoint: parseGproCash(val('BonusPoint')),
  bonusChamp: parseGproCash(val('BonusChamp')),
  races: parseInt(val('NbRaces')) || null,
  };
  return { driverName: (root.querySelector('h1.block') || {}).textContent ? root.querySelector('h1.block').textContent.replace(/Driver profile:/i, '').trim() : '', ask, cash, visibility, champDisabled, offerCost, offerCostText, timerText, totalOffers, groupCodes, current };
  } catch (e) { return null; }
  }

 // TD profile page parser - UNVERIFIED against a real live page (no TD profile page has ever been
 // captured in this project, unlike DriverProfile.asp). The exact page URL isn't guessed either -
 // callers must pass the real href captured from the TD market table's own link
 // (parseAvailListDOM's row.profileHref) rather than a hardcoded path. Field names/labels here
 // (Leadership, Mechanics, Electronics, Aerodynamics, Pit Coordination, Motivation, Experience,
 // Overall, Age) are the exact API field names confirmed in gpro-public-api.yml's
 // TDProfileResponse/SortTD enum, tried as both th/td label text AND element ids (mirroring
 // parseDriverProfileDOM's id-based lookup) since we don't know which pattern the real page uses.
 function parseTdProfileDOM(root) {
 root = root || document;
 try {
 const out = {};
 const labelMap = {
 'overall': 'overall', 'leadership': 'leadership', 'mechanics': 'mechanics', 'mechanical': 'mechanics',
 'electronics': 'electronics', 'aerodynamics': 'aerodynamics', 'experience': 'experience', 'exp': 'experience',
 'pitcoordination': 'pitCoord', 'pitcoord': 'pitCoord', 'pitstop': 'pitCoord',
 'motivation': 'motivation', 'age': 'age',
 };
 root.querySelectorAll('th').forEach((th) => {
 const label = th.textContent.replace(/:/g, '').replace(/\s+/g, '').toLowerCase();
 const td = th.parentElement.querySelector('td');
 if (!td || !labelMap[label]) return;
 const v = parseInt((td.textContent || '').replace(/[^\d]/g, ''));
 if (!isNaN(v)) out[labelMap[label]] = v;
 });
 if (Object.keys(out).length === 0) {
 // Fallback: try element ids the same shape as parseDriverProfileDOM's (Conc/Talent/etc)
 const idMap = { Leadership: 'leadership', Mechanics: 'mechanics', Electronics: 'electronics', Aero: 'aerodynamics', Experience: 'experience', PitCoord: 'pitCoord', Motivation: 'motivation' };
 Object.entries(idMap).forEach(([id, key]) => {
 const el = root.getElementById(id);
 if (!el) return;
 const v = parseInt((el.textContent || '').replace(/[^\d]/g, ''));
 if (!isNaN(v)) out[key] = v;
 });
 }
 if (Object.keys(out).length === 0) { logDebug('[GPRO][parseTdProfileDOM] no recognizable fields found - page markup unconfirmed'); return null; }
 const h1 = root.querySelector('h1.block');
 out.tdName = h1 ? h1.textContent.replace(/technical director profile:/i, '').trim() : '';
 return out;
 } catch (e) { return null; }
 }

 function parseTrackDetailsDOM(root) {
 root = root || document;
 try {
 const getValCell = (label) => {
 const tds = root.querySelectorAll('td[align="right"]');
 for (const td of tds) {
 if (td.textContent.trim() === label) return td.nextElementSibling;
 }
 return null;
 };
 const textOf = (label) => { const el = getValCell(label); return el ? el.textContent.trim() : null; };
 const titleOf = (label) => { const el = getValCell(label); return el ? el.getAttribute('title') : null; };
 const laps = parseInt(textOf('Laps:')) || null;
 if (!laps) return null;
 const pitsStr = textOf('Time in/out of pits:');
 const timeInOutPits = pitsStr ? parseFloat(pitsStr) : null;
 const trackPower = parseInt(titleOf('Power:')) || null;
 const trackHandl = parseInt(titleOf('Handling:')) || null;
 const trackAccel = parseInt(titleOf('Acceleration:')) || null;
 const fuelConsumption = textOf('Fuel consumption:');
 const tyreWear = textOf('Tyre wear:');
 // Field names match the real /TrackProfile API response (`overtaking`, `gripLevel` - confirmed
 // in gpro-public-api.yml) so DOM- and API-sourced track data are interchangeable. Used by the
 // Driver Strategy risk advisor (overtake/defend depend heavily on passing difficulty; grip trims
 // both dials on slippery tracks).
 const overtaking = textOf('Overtaking:');
 const gripLevel = textOf('Grip level:');
 // Added 2026-07-27 to derive a per-track weather-period lap conversion (see
 // estimateLapsPerWeatherPeriod/renderRaceSetup's rain-stop-window calc) instead of a single
 // flat constant calibrated from one track. Field names match the real /TrackProfile API
 // response exactly (`avgSpeed`, `lapDistance` - confirmed in gpro-public-api.yml) so DOM- and
 // API-sourced track data stay interchangeable, same convention as overtaking/gripLevel above.
 const avgSpeedStr = textOf('Average speed:');
 const avgSpeed = avgSpeedStr ? parseFloat(avgSpeedStr) : null;
 const lapDistanceStr = textOf('Lap distance:');
 const lapDistance = lapDistanceStr ? parseFloat(lapDistanceStr) : null;
 const h1 = root.querySelector('h1.block');
 const trackName = h1 ? h1.textContent.trim() : '';
 return { laps, timeInOutPits, trackPower, trackHandl, trackAccel, fuelConsumption, tyreWear, overtaking, gripLevel, avgSpeed, lapDistance, trackName };
 } catch (e) { return null; }
 }

 // Calendar.asp?Group=X - season's 17 races in order, each a link to TrackDetails.asp?id=N (per
 // docs/page-structures.md). Added 2026-07-27 as the season-wide track-specs pre-cache source (see
 // backgroundCacheSeasonTrackSpecs) - lets estimateLapsPerWeatherPeriod() have real per-track
 // avgSpeed/lapDistance data for EVERY race in the season, not just whichever one the existing
 // "next race" link on gpro.asp happened to point at recently.
 function parseCalendarDOM(root) {
 root = root || document;
 try {
 const races = [];
 root.querySelectorAll('a[href*="TrackDetails.asp?id="]').forEach((a) => {
 const idMatch = a.getAttribute('href').match(/id=(\d+)/i);
 if (!idMatch) return;
 const name = a.textContent.trim();
 if (name) races.push({ id: parseInt(idMatch[1]), name });
 });
 return races.length ? races : null;
 } catch (e) { return null; }
 }

 function parseTyreSuppliersDOM(root) {
 root = root || document;
 try {
 const suppliers = [];
 let active = null;
 // #tyresuppliers .column was confirmed live 2026-07-19; fall back to any .column that has
 // both an <h2> and a "Dry performance" row if that container id ever changes, rather than
 // silently returning null with no diagnostic - a live-markup mismatch here previously had no
 // visible symptom other than the Home dashboard quietly saying "Missing" forever.
 let cols = root.querySelectorAll('#tyresuppliers .column');
 if (!cols.length) {
 cols = Array.from(root.querySelectorAll('.column')).filter(c => c.querySelector('h2') && /Dry performance/i.test(c.textContent));
 }
 if (!cols.length) { logDebug('[GPRO][parseTyreSuppliersDOM] no supplier columns found - page markup may have changed'); return null; }
 cols.forEach((col) => {
 const h2 = col.querySelector('h2');
 if (!h2) return;
 const name = h2.textContent.trim();
 let dry = null, wet = null, peakTemperature = null, durability = null, warmupDistance = null;
 col.querySelectorAll('table.normal tr').forEach((tr) => {
 const label = (tr.children[0] && tr.children[0].textContent || '').trim();
 const valTd = tr.children[1];
 if (!valTd) return;
 const titleEl = valTd.querySelector('[title]');
 const title = titleEl ? parseInt(titleEl.getAttribute('title')) : null;
 if (/Dry performance/i.test(label)) dry = title;
 else if (/Wet performance/i.test(label)) wet = title;
 else if (/Peak temperature/i.test(label)) peakTemperature = parseInt(valTd.textContent) || null;
 else if (/Durability/i.test(label)) durability = title;
 else if (/Warmup distance/i.test(label)) warmupDistance = title;
 });
 const costMatch = (col.textContent.match(/Cost per race:\s*\$([\d.]+)/) || [])[1];
 const costPerRace = costMatch ? parseInt(costMatch.replace(/\./g, '')) : null;
 const supplierObj = { name, dryPerformance: dry, wetPerformance: wet, peakTemperature, durability, warmupDistance, costPerRace };
 suppliers.push(supplierObj);
 if (/Contract active/i.test(col.textContent)) active = supplierObj;
 });
 return suppliers.length ? { suppliers, activeSupplierName: active ? active.name : null } : null;
 } catch (e) { return null; }
 }

  // Staff concentration/stress from StaffAndFacilities.asp - plain digit values, not level-dot bars.
  // Field names match the real /StaffAndFacilities API response so DOM- and API-sourced data are
  // interchangeable. Expanded 2026-07-19 to cover everything renderStaff needs (fixed init()
  // fetching /Office instead of /StaffAndFacilities). Reads `<th>Label:</th><td>N</td>` pairs from
  // both the staff-skills and facility-levels tables.
  function parseStaffFacilitiesDOM(root) {
 root = root || document;
 try {
 const out = {};
 const staffLabels = {
 'overall': 'overall', 'experience': 'experience', 'motivation': 'motivation',
 'technicalskill': 'technicalSkill', 'stresshandling': 'stressHandling',
 'concentration': 'concentration', 'efficiency': 'efficiency',
 };
 const facilityLabels = {
 'windtunnel': 'windtunnel', 'pitstoptrainingcenter': 'pitstopTrainingCenter',
 'r&dworkshop': 'rdWorkshop', 'r&ddesigncenter': 'rdDesign', 'r&ddesign': 'rdDesign',
 'engineeringworkshop': 'engineering', 'engineering': 'engineering',
 'alloyandchemicallab': 'lab', 'lab': 'lab', 'commercial': 'commercial',
 };
 root.querySelectorAll('th').forEach((th) => {
 const label = th.textContent.replace(/:/g, '').replace(/\s+/g, '').toLowerCase();
 const td = th.parentElement.querySelector('td');
 if (!td) return;
 const val = parseInt(td.textContent) || 0;
 if (staffLabels[label]) out[staffLabels[label]] = val;
 else if (facilityLabels[label]) out[facilityLabels[label]] = val;
 });
 // GPRO's own cap ("Your maximum level of training is currently N") - authoritative, so the
 // advisor never has to re-derive it from the facility average.
 const capMatch = (root.body ? root.body.textContent : root.textContent || '').match(/maximum level of training is currently\s*(\d+)/i);
 if (capMatch) out.maxTrainingLevel = parseInt(capMatch[1]);
 // Real upgrade prices from each facility's dropdown ("Upgrade to level 5 ($656.250)" - the
 // price of going straight from the current level to N). Added 2026-10-24: the advisor used a
 // flat guessed $500K/level, showing $2.5M for L0->L5 when the page itself said $656,250.
 const facilitySelects = { slWindtunnel: 'windtunnel', slPitStop: 'pitstopTrainingCenter', slRDWorkshop: 'rdWorkshop', slRDDesignCenter: 'rdDesign', slEngineering: 'engineering', slLab: 'lab', slCommercial: 'commercial' };
 const upgradeCosts = {};
 Object.keys(facilitySelects).forEach((name) => {
 const sel = root.querySelector(`select[name="${name}"]`);
 if (!sel) return;
 const byLevel = {};
 Array.from(sel.options).forEach((opt) => {
 const m = (opt.textContent || '').match(/level\s*(\d+)\s*\(\s*(\$[\d.,]+)\s*\)/i);
 if (m && /upgrade/i.test(opt.textContent)) byLevel[parseInt(m[1])] = parseGproCash(m[2]);
 });
 if (Object.keys(byLevel).length) upgradeCosts[facilitySelects[name]] = byLevel;
 });
 if (Object.keys(upgradeCosts).length) out.upgradeCosts = upgradeCosts;
 return Object.keys(out).length ? out : null;
 } catch (e) { return null; }
 }

 // Parses NegotiationsOverview.asp DOM for car spots and ongoing negotiations.
 // Replaces the /NegOverview API call with zero-budget DOM scraping.
 function parseNegOverviewDOM(root) {
 root = root || document;
 try {
 const out = { carSpots: [], carSpotsTaken: 0, ongNegs: [], comms: [] };

 // Car spots: table rows with car spot name, sponsor, amount, races left, satisfaction
 const tables = root.querySelectorAll('table');
 tables.forEach(table => {
 const headers = [];
 table.querySelectorAll('tr:first-child th, tr:first-child td').forEach(th => {
  headers.push(th.textContent.trim().toLowerCase());
 });
 // Look for car spots table (has "car spot" or "sponsor" in headers)
 const hasCarSpots = headers.some(h => h.includes('car spot') || h.includes('sponsor'));
 if (hasCarSpots) {
  table.querySelectorAll('tr').forEach((tr, i) => {
  if (i === 0) return; // skip header
  const cells = tr.querySelectorAll('td');
  if (cells.length >= 4) {
   const spotName = cells[0]?.textContent?.trim() || '';
   const sponsorName = cells[1]?.textContent?.trim() || '';
   const amount = cells[2]?.textContent?.trim() || '';
   const racesLeft = cells[3]?.textContent?.trim() || '';
   const satisfaction = cells[4]?.textContent?.trim() || '';
   if (spotName) {
    const empty = !sponsorName || sponsorName === '(empty)' || sponsorName === '';
    out.carSpots.push({
     carSpotName: spotName,
     sponsorId: empty ? null : 1,
     name: empty ? '' : sponsorName,
     amount: amount,
     racesLeft: parseInt(racesLeft) || 0,
     satisfaction: satisfaction,
    });
    if (!empty) out.carSpotsTaken++;
   }
  }
  });
 }
 });

 // Ongoing negotiations: table rows with sponsor, spot, amount, duration, progress, priority
 tables.forEach(table => {
 const headers = [];
 table.querySelectorAll('tr:first-child th, tr:first-child td').forEach(th => {
  headers.push(th.textContent.trim().toLowerCase());
 });
 const hasNegs = headers.some(h => h.includes('negotiation') || h.includes('progress'));
 if (hasNegs && !headers.some(h => h.includes('car spot'))) {
  table.querySelectorAll('tr').forEach((tr, i) => {
  if (i === 0) return;
  const cells = tr.querySelectorAll('td');
  if (cells.length >= 5) {
   const name = cells[0]?.textContent?.trim() || '';
   const spot = cells[1]?.textContent?.trim() || '';
   const amount = cells[2]?.textContent?.trim() || '';
   const duration = cells[3]?.textContent?.trim() || '';
   const progress = cells[4]?.textContent?.trim() || '';
   if (name) {
    out.ongNegs.push({
     name, carSpotName: spot, amount, duration, progress,
     priority: cells[5]?.textContent?.trim() || '',
     contested: cells[6]?.textContent?.trim() || '',
     attention: progress.includes('?') || progress.includes('stalled'),
     sponsorId: 1,
    });
   }
  }
  });
 }
 });

 // Recent messages
 const msgEls = root.querySelectorAll('.message, [class*="message"], [class*="comm"]');
 msgEls.forEach(el => {
 const text = el.textContent?.trim();
 if (text && text.length > 5 && text.length < 500) {
  out.comms.push({ msg: text, dt: '' });
 }
 });

 return out;
 } catch (e) { return null; }
 }

 // Parses NegotiateSponsor.asp — the page where a single sponsor's negotiation is conducted.
 // Extracts the sponsor's identity, the negotiation progress, and any questions the sponsor
 // is currently asking (each question + its answer options). Replaces the /NegotiateSponsor
 // API call with zero-budget DOM scraping so the advisor works on the live page directly.
 function parseNegotiateSponsorDOM(root) {
 root = root || document;
 try {
 const out = { sponsorName: '', negotiation: 0, progress: 0, questions: [], characteristics: {} };

 // Read identity and progress from the page's labelled data rows. The advisor panel is also
 // inside document, so broad text searches can accidentally read the panel's own old values.
 const normalizeText = (value) => String(value || '').replace(/\s+/g, ' ').trim();
 const pageRow = (label) => Array.from(root.querySelectorAll('tr')).find((row) => {
  const header = row.querySelector('th');
  return header && normalizeText(header.textContent).replace(/:$/, '').toLowerCase() === label;
 });
 const cellText = (row) => row && row.querySelector('th')?.nextElementSibling?.textContent
  ? normalizeText(row.querySelector('th').nextElementSibling.textContent) : '';
 const companyRow = pageRow('company name');
 const categoryRow = pageRow('sponsor category');
 const progressRow = pageRow('negotiation progress');
 out.sponsorName = cellText(companyRow);
 out.sponsorCategory = cellText(categoryRow);
 const progressMatch = cellText(progressRow).match(/(\d+(?:\.\d+)?)\s*%/);
 if (progressMatch) out.progress = parseFloat(progressMatch[1]);
 // Negotiation questions: GPRO asks up to 5. Markup varies between sponsor pages, so detect
 // normalized question text in any visible container and collect options from the nearest radio group.

 const questionStems = [
  'Which area of the car would our advertisement be placed on?',
  'What are you expecting to achieve next season?',
  'How popular is your driver with the fans?',
  'What do you think of the amount per race we proposed?',
  'What do you think of the contract duration we proposed?',
 ];
 const questionNodes = Array.from(root.querySelectorAll('td,th,label,p,span,div,li'));
 const normalizeQuestion = (value) => normalizeText(value).toLowerCase().replace(/\badvertisment\b/g, 'advertisement');
 const radioText = (input) => {
  const id = input.getAttribute('id');
  const linked = id ? Array.from(root.querySelectorAll('label')).find(label => label.getAttribute('for') === id) : null;
  const label = linked || input.closest('label');
  if (label) return normalizeText(label.textContent);
  const sibling = input.nextElementSibling;
  if (sibling) {
   const text = normalizeText(sibling.textContent);
   if (text) return text;
  }
  return normalizeText(input.parentElement && input.parentElement.textContent);
 };
 const collectInputs = (el) => {
  const seen = new Set();
  const inputs = [];
  let container = el;
  while (container) {
   container.querySelectorAll?.('input[type="radio"], input[type="checkbox"]').forEach((input) => {
    if (!seen.has(input)) { seen.add(input); inputs.push(input); }
   });
   if (container === root || container.tagName === 'FORM') break;
   container = container.parentElement;
  }
  if (inputs.length) return inputs;
  // Some sponsor layouts put the prompt in one table and the answers in a sibling
  // table. On this page only the active question's answer controls are rendered.
  return Array.from(root.querySelectorAll('input[type="radio"], input[type="checkbox"]'));
 };
 questionStems.forEach((stem) => {
  const wanted = normalizeQuestion(stem);
  const matches = questionNodes.filter((el) => normalizeQuestion(el.textContent).includes(wanted));
  const el = matches.sort((a, b) => normalizeText(a.textContent).length - normalizeText(b.textContent).length)[0];
  // The question text is authoritative. Answer controls can be rendered as native inputs,
  // image/custom controls, or after the initial page parse, so they must not gate detection.
  const pageHasQuestion = normalizeQuestion(root.textContent).includes(wanted);
  if (!el && !pageHasQuestion) return;
  const inputs = collectInputs(el || root);
  const options = [];
  inputs.forEach((input) => {
   const text = radioText(input);
   if (text && text.length > 1 && text.length < 120 && !options.includes(text)) options.push(text);
  });
  out.questions.push({ question: stem, options });
 }); // Sponsor characteristics are rendered as level bars. Their numeric value is in the bar's
 // title/alt attribute, not in visible cell text, so parse that exact metadata.
 const charLabels = { finances: 'finances', expectations: 'expectations', patience: 'patience', reputation: 'reputation', image: 'image', negotiation: 'negotiation' };
 Object.entries(charLabels).forEach(([label, key]) => {
  const row = pageRow(label);
  const valueCell = row?.querySelector('th')?.nextElementSibling;
  const marker = valueCell?.querySelector('.flag[title], .flag[alt]');
  const raw = marker?.getAttribute('title') || marker?.getAttribute('alt') || '';
  const value = parseInt(raw, 10);
  if (value >= 1 && value <= 7) out.characteristics[key] = value;
 }); return out;
 } catch (e) { return null; }
 }

 // Weather from Qualify.asp/Qualify2.asp/RaceSetup.asp, shaped to match what extractWeather()
 // expects at the top level of a /Practice response (raceQ{1-4}TempLow/High/RainPLow/RainPHigh/
 // HumLow/HumHigh) - lets a background-fetched Qualify.asp page fully stand in for a failed
 // /Practice call, not just the Q1/Q2 temp boxes scrapeSessionTempsFromDOM() already handles live.
 function parseWeatherDOM(root) {
 root = root || document;
 try {
 const segCells = Array.from(root.querySelectorAll('td')).filter((td) => /Rain probability/i.test(td.textContent));
 if (segCells.length < 4) return null;
 const out = {};
 segCells.slice(0, 4).forEach((td, i) => {
 const txt = td.textContent;
 const tempM = txt.match(/Temp:\s*(-?\d+)\D*(-?\d+)?/);
 const humM = txt.match(/Humidity:\s*(-?\d+)%?\D*(-?\d+)?/);
 const rainM = txt.match(/Rain probability:\s*(-?\d+)%?\D*(-?\d+)?/);
 const n = i + 1;
 const tL = tempM ? parseInt(tempM[1]) : null;
 out[`raceQ${n}TempLow`] = tL;
 out[`raceQ${n}TempHigh`] = tempM && tempM[2] !== undefined ? parseInt(tempM[2]) : tL;
 const hL = humM ? parseInt(humM[1]) : null;
 out[`raceQ${n}HumLow`] = hL;
 out[`raceQ${n}HumHigh`] = humM && humM[2] !== undefined ? parseInt(humM[2]) : hL;
 const rL = rainM ? parseInt(rainM[1]) : 0;
 out[`raceQ${n}RainPLow`] = rL;
 out[`raceQ${n}RainPHigh`] = rainM && rainM[2] !== undefined ? parseInt(rainM[2]) : rL;
 });
 return out;
 } catch (e) { return null; }
 }

 // Car part levels/wear + car character (P/H/A) straight from Qualify.asp/Qualify2.asp's own
 // "Setup related parts" table - both pages render this table with real numbers, so on-page
 // requests never need to hit /UpdateCar at all. NOT present on RaceSetup.asp (only editable input
 // boxes there, no readout), so only wire this in for the qualify1/qualify2 init branch.
 function parseQualifyCarDOM(root) {
 root = root || document;
 try {
 const nameToIdx = { chassis: 0, engine: 1, 'front wing': 2, 'rear wing': 3, underbody: 4,
 sidepods: 5, cooling: 6, gear: 7, brakes: 8, suspension: 9, electronics: 10 };
 const car = {};
 let found = false;
 root.querySelectorAll('td[bgcolor="#1B2D47"]').forEach((td) => {
 const label = td.textContent.replace(/ /g, ' ').trim().replace(/:$/, '').toLowerCase();
 const idx = nameToIdx[label];
 if (idx === undefined) return;
 const lvlTd = td.nextElementSibling;
 const wearTd = lvlTd ? lvlTd.nextElementSibling : null;
 if (!lvlTd || !wearTd) return;
 car[PART_LVL_KEYS[idx]] = parseInt(lvlTd.textContent) || 0;
 car[PART_WEAR_KEYS[idx]] = parseInt(wearTd.textContent) || 0;
 found = true;
 });
 if (!found) return null;
 root.querySelectorAll('td[bgcolor="#1B2D47"]').forEach((td) => {
 const label = td.textContent.trim().replace(/:$/, '').toLowerCase();
 if (label !== 'power' && label !== 'handling' && label !== 'acceleration') return;
 const valTd = td.nextElementSibling;
 const v = valTd ? parseInt(valTd.textContent) || 0 : 0;
 if (label === 'power') car.carPower = v; else if (label === 'handling') car.carHandl = v; else car.carAccel = v;
 });
 return car;
 } catch (e) { return null; }
 }

 // Weather + track name straight from the CURRENT Qualify.asp/Qualify2.asp/RaceSetup.asp page -
 // whichever of those three the user is actually on, its own weather widget/forecast is exactly
 // the /Practice data, at zero network cost.
 function buildLivePracticeDOM() {
 const w = parseWeatherDOM(document);
 if (!w) return null;
 const h2 = document.querySelector('h2');
 const m = h2 && h2.textContent.match(/Next race:\s*(.+)/i);
 if (m) w.trackName = m[1].trim();
 return w;
 }

 // Testing.asp's completed-stints table, shaped to match what calcTyreStrategyGapp/calcFuelSimple
 // read off a /Testing response (testing.stintsDone[].setFuel/fuelLeft/lapsDone). UNVERIFIED
 // against a live Testing.asp page (this project has no way to hold a real session open there) -
 // written defensively with multiple fallback text patterns, same style as parseUpdateCarDOM's
 // cash-parsing, rather than committing to brittle exact selectors we can't confirm. If this
 // silently returns null on a real page, that's a signal to capture the real markup into
 // docs/page-structures.md and fix the patterns here - getDataDomOnly() falls back to the DOM-fed
 // stale cache (or ultimately shows "no data yet") rather than ever guessing at fuel numbers.
 function parseTestingDOM(root) {
 root = root || document;
 try {
 // Live heading 2026-10-30: "Testing: Kyalami (South Africa)" - the old pattern only knew
 // "Testing at"/"Track:", so the advisor never learned the testing track.
 const heads = Array.from(root.querySelectorAll('h1,h2,h3')).map((e) => e.textContent.replace(/\s+/g, ' ').trim());
 const trackH = heads.find((t) => /^(?:Next race|Testing(?: at)?|Track)\s*:?\s*\S/i.test(t) && !/standings|track information|past testing/i.test(t));
 const trackM = trackH && trackH.match(/^(?:Next race|Testing(?: at)?|Track)\s*:?\s*(.+?)(?:\s*\([^)]*\))?$/i);
 const trackName = trackM ? trackM[1].trim() : null;
 const allText = (root.body || root).textContent.replace(/\s+/g, ' ');
 const lapsM = allText.match(/laps done:\s*(\d+)\s*\/\s*(\d+),\s*stints done:\s*(\d+)\s*\/\s*(\d+)/i);
 const session = lapsM ? { lapsDone: +lapsM[1], lapsMax: +lapsM[2], stintsDone: +lapsM[3], stintsMax: +lapsM[4] } : null;
 const tempM = allText.match(/Current weather[\s\S]{0,80}?Temp:\s*(-?\d+)/i);
 const temp = tempM ? +tempM[1] : null;
 // "Current points distribution" rows: Test / R&D / Engineering / Car character points, P H A.
 const points = {};
 [['test', /Test points/i], ['rd', /R&D points/i], ['eng', /Engineering points/i], ['ccp', /Car character points(?! history)/i]].forEach(([k, re]) => {
 const row = Array.from(root.querySelectorAll('tr')).find((tr) => !tr.querySelector('tr') && re.test(tr.textContent) && !/history/i.test(tr.textContent));
 const v = row ? (row.textContent.match(/-?\d+/g) || []).slice(-3).map(Number) : null;
 if (v && v.length === 3) points[k] = { p: v[0], h: v[1], a: v[2] };
 });

 // Each completed stint is typically a table row with "Laps done" (e.g. "12/15"), a fuel-set
 // amount, and fuel remaining - look for rows containing a laps-done-style fraction plus two
 // nearby numeric fuel figures, rather than assuming a specific table id/class.
 const stintsDone = [];
 root.querySelectorAll('tr').forEach((tr) => {
 const text = tr.textContent || '';
 const lapsM = text.match(/(\d+)\s*\/\s*(\d+)/);
 if (!lapsM) return;
 const nums = Array.from(text.matchAll(/(?<![\d.])(\d{1,3})(?:\s*[Ll])?(?![\d.])/g)).map(m => parseInt(m[1]));
 // Heuristic: the laps-done fraction contributes 2 of the matched numbers; look for at least
 // 2 more plausible fuel-litre values (0-180, GPRO's tank cap) elsewhere in the row.
 const fuelCandidates = nums.filter(n => n > 0 && n <= 180 && n !== parseInt(lapsM[1]) && n !== parseInt(lapsM[2]));
 if (fuelCandidates.length >= 2) {
 stintsDone.push({ lapsDone: `${lapsM[1]}/${lapsM[2]}`, setFuel: fuelCandidates[0], fuelLeft: fuelCandidates[1] });
 }
 });

 if (!trackName && !stintsDone.length) return null;
  // Live part level + wear, shown on the Testing page itself (read 2026-11-21: rows like
  // "Front wing: | 3 | 12% | (0-999) | Chassis: | 3 | 6%", "Gear:" = Gearbox). The testing gate
  // re-checks before every stint against THESE numbers - the cached UpdateCar copy doesn't change
  // while stints are driven (S113 before R12: 6 x 8-lap stints all gated on the pre-test 80%
  // gearbox -> 92%, after GPRO's one car update of the race was already used).
  const TEST_PART_NAMES = { 'chassis': 'Chassis', 'engine': 'Engine', 'front wing': 'Front Wing', 'rear wing': 'Rear Wing', 'underbody': 'Underbody', 'sidepods': 'Sidepods', 'cooling': 'Cooling', 'gear': 'Gearbox', 'gearbox': 'Gearbox', 'brakes': 'Brakes', 'suspension': 'Suspension', 'electronics': 'Electronics' };
  const partWear = {};
  Array.from(root.querySelectorAll('tr')).filter((tr) => !tr.querySelector('tr')).forEach((tr) => {
  const cells = Array.from(tr.cells || []).map((c) => c.textContent.replace(/\s+/g, ' ').trim());
  for (let i = 0; i + 2 < cells.length; i++) {
  const m = /^([A-Za-z ]+):$/.exec(cells[i]);
  const nm = m && TEST_PART_NAMES[m[1].trim().toLowerCase()];
  const lv = /^\d+$/.test(cells[i + 1]) ? +cells[i + 1] : null, w = /^(\d+)%$/.exec(cells[i + 2]);
  if (nm && lv != null && w) partWear[nm] = { level: lv, wear: +w[1] };
  }
  });
 return { trackName, stintsDone, session, points, temp, partWear: Object.keys(partWear).length === 11 ? partWear : null };
 } catch (e) { return null; }
 }

 // Parses the TrainingSession.asp DOM to extract driver skills, training sessions, and contract.
 function parseTrainingSessionDOM(root) {
 root = root || document;
 try {
 const out = { skills: {}, sessions: [], contract: {}, career: {}, energy: null, driverName: '' };

 // Driver name from <h1>
 const h1 = root.querySelector('h1.block');
 if (h1) out.driverName = h1.textContent.replace(/Driver training:/i, '').trim();

 // Energy bar
 const barLabel = root.querySelector('.barLabel');
 if (barLabel) {
 const em = barLabel.textContent.match(/(\d+)/);
 if (em) out.energy = parseInt(em[1]);
 }

 // Skills from <th>/<td> pairs in the skills table
 const skillMap = {
 'overall': 'overall', 'concentration': 'concentration', 'talent': 'talent',
 'aggressiveness': 'aggressiveness', 'experience': 'experience',
 'technicalinsight': 'techInsight', 'stamina': 'stamina',
 'charisma': 'charisma', 'motivation': 'motivation',
 'reputation': 'reputation',
 };
 root.querySelectorAll('th').forEach(th => {
 const label = th.textContent.replace(/:/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, '').toLowerCase();
 const td = th.parentElement && th.parentElement.querySelector('td');
 if (!td) return;
 const val = parseInt((td.textContent || '').replace(/[^\d]/g, ''));
 if (skillMap[label] && !isNaN(val)) out.skills[skillMap[label]] = val;
 });

 // Weight and age (separate rows)
 root.querySelectorAll('th').forEach(th => {
 const label = th.textContent.replace(/:/g, '').replace(/\s+/g, '').toLowerCase();
 const td = th.parentElement && th.parentElement.querySelector('td');
 if (!td) return;
 const val = parseInt((td.textContent || '').replace(/[^\d]/g, ''));
 if (label === 'weightkg') out.weight = val || null;
 if (label === 'age') out.age = val || null;
 });

 // Contract details
 const contractMap = { 'salary': 'salary', 'pointsbonus': 'pointsBonus', 'podiumbonus': 'podiumBonus', 'winbonus': 'winBonus', 'trophybonus': 'trophyBonus', 'racesleft': 'racesLeft' };
 root.querySelectorAll('th').forEach(th => {
 const label = th.textContent.replace(/:/g, '').replace(/\s+/g, '').toLowerCase();
 const td = th.parentElement && th.parentElement.querySelector('td');
 if (!td) return;
 const raw = (td.textContent || '').trim();
 const val = parseInt(raw.replace(/[^\d]/g, ''));
 if (contractMap[label]) out.contract[contractMap[label]] = val || 0;
 });

 // Career stats
 const careerMap = { 'trophies': 'trophies', 'numberofgps': 'gPs', 'wins': 'wins', 'podiums': 'podiums', 'pointsscored': 'points', 'polepositions': 'poles', 'fastestlaps': 'fastestLaps', 'avpts/race': 'avPtsRace' };
 root.querySelectorAll('th').forEach(th => {
 const label = th.textContent.replace(/:/g, '').replace(/\s+/g, '').toLowerCase();
 const td = th.parentElement && th.parentElement.querySelector('td');
 if (!td) return;
 const raw = (td.textContent || '').trim();
 if (careerMap[label]) {
 if (label === 'avpts/race') out.career[careerMap[label]] = parseFloat(raw) || 0;
 else out.career[careerMap[label]] = parseInt(raw.replace(/[^\d]/g, '')) || 0;
 }
 });

 // Training sessions from the <select> dropdown
 const sel = root.querySelector('select[name="SessionType"]');
 if (sel) {
 const costMap = { 'fitness': 750000, 'yoga': 700000, 'pr': 500000, 'tech': 600000, 'sportspsychologist': 400000, 'ninja': 550000, 'spa': 500000 };
 Array.from(sel.options).forEach(opt => {
 out.sessions.push({ id: opt.value, label: opt.text, cost: costMap[opt.value] || 0 });
 });
 }

 return out;
 } catch (e) { return null; }
 }

 // Runs once per passive page load (DriverProfile/TrackDetails/Suppliers/StaffAndFacilities) - no
 // extra panel, just capture into the stale-fallback cache.
 // Foundational storage piece for a possible future driver attribute-drift estimator: persists
 // one snapshot per driver per day, capped at 60
 // entries (~2 months of daily visits) per driver, keyed by driver ID so scouted drivers get their
 // own history alongside the account's own. Deliberately storage-only for now - no drift
 // *prediction* is built on top of this yet (that needs a real methodology, not a guess), but the
 // data has to start accumulating before that can ever be built at all.
 const DRIVER_HISTORY_MAX = 60;
 function appendDriverSnapshot(driverId, attrs) {
 if (!driverId || !attrs) return;
 try {
 const key = 'gpro_driver_history_' + driverId;
 const raw = GM_getValue(key, null);
 const history = raw ? JSON.parse(raw) : [];
 const today = new Date().toISOString().slice(0, 10);
 const last = history[history.length - 1];
 const snapshot = { date: today, time: Date.now(), ...attrs };
 if (last && last.date === today) {
 history[history.length - 1] = snapshot; // same-day revisit: replace, don't duplicate
 } else {
 history.push(snapshot);
 if (history.length > DRIVER_HISTORY_MAX) history.shift();
 }
 GM_setValue(key, JSON.stringify(history));
 } catch (e) { /* storage full or similar - drop silently, same as other cache writes */ }
 }

 function runPassiveCapture() {
 const path = location.pathname;
 if (path.includes('DriverProfile.asp')) {
 const d = parseDriverProfileDOM();
 if (d) {
 // DriverProfile.asp?ID=N can show ANY driver's profile (e.g. scouting a target from the
 // new Driver Market page), but the generic '/DriProfile' stale-cache slot is read
 // everywhere else (Q1/Q2/RaceSetup setup+strategy calcs) assuming it's always the
 // account's OWN driver. Without this check, visiting a scouted driver's profile would
 // silently overwrite the account's own cached driver data with someone else's attributes,
 // corrupting every calculation that depends on driver stats until the next own-profile
 // capture. Only cache here when there's no ?ID= param (own profile via normal navigation) or
 // it matches the own driver ID read off gpro.asp's driver link (backgroundCaptureAuxPages).
 const urlId = new URLSearchParams(location.search).get('ID') || new URLSearchParams(location.search).get('id');
 const ownDriId = GM_getValue('gpro_own_driver_id', '');
 if (!urlId || (ownDriId && String(urlId) === String(ownDriId))) {
 setStaleData('/DriProfile', d);
 }
 // Snapshot goes to per-driver history regardless of own-vs-scouted (that's the whole
 // point - scouted drivers need history too), keyed by whichever ID this profile actually
 // is (fall back to the own driver ID only when the page has no ?ID= of its own).
 appendDriverSnapshot(urlId || ownDriId, d);
 }
 } else if (path.includes('TrackDetails.asp')) {
 const t = parseTrackDetailsDOM();
 if (t) setStaleData('/TrackProfile', t);
 } else if (path.includes('Suppliers.asp')) {
 const s = parseTyreSuppliersDOM();
 if (s) setStaleData('/TyreSuppliers', s);
 } else if (path.includes('StaffAndFacilities.asp')) {
 const staff = parseStaffFacilitiesDOM();
 if (staff) setStaleData('/StaffAndFacilities', staff);
 } else if (path.includes('Testing.asp')) {
 const t = parseTestingDOM();
 if (t) setStaleData('/Testing', t);
 }
 }

 // Runs async jobs with a hard cap on how many are in flight at once. Every fan-out point in this
 // file previously fired its whole batch simultaneously - up to 30 parallel page fetches from the
 // market full-stat scan and 17 from the season track-specs pre-cache. That is a lot of
 // simultaneous load to put on gpro.net from one browser tab, risks tripping rate limiting, and
 // gains little over a small pool since the bottleneck is the server, not us.
 async function mapLimit(items, limit, fn) {
 const results = new Array(items.length);
 let next = 0;
 const workers = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
 while (true) {
 const i = next++;
 if (i >= items.length) return;
 try { results[i] = { status: 'fulfilled', value: await fn(items[i], i) }; }
 catch (e) { results[i] = { status: 'rejected', reason: e }; }
 }
 });
 await Promise.all(workers);
 return results;
 }
 const NET_CONCURRENCY = 4;
 // Pre-scan preview table cap only (mkShortlistSection's initial mkMarketTable, before any profile
 // fetch has happened) - purely a display truncation, not a filtering decision.
 const MARKET_SCAN_MAX = 60;
 // Real full-stat scan safety cap (2026-08-11, v6.8.1, raised again same day in v6.8.3): since
 // whole-market auto-pagination (v6.8.0) a "market" can now be several THOUSAND candidates (a real
 // Rookie market was observed at 92 pages / ~4600 rows), so scanning must be narrowed by the CHEAP
 // filter-bar fields (Age/Salary/Offers - no profile fetch needed) BEFORE any expensive
 // per-candidate scan runs (see cheapFilteredRows) - that's the real reduction. This is only the
 // hard backstop for whatever's left after that narrowing, so scanning never fetches an unbounded
 // number of profile pages if the user clears every cheap filter on a huge market. Raised from 60
 // (2026-08-11, explicit user request: "I want the advisor to automatically filter all the
 // drivers... giving me all drivers that fulfil the filter requirements" - a 60-cap silently
 // dropped valid candidates even after cheap pre-filtering), then 300 to 500 the same day, then
 // 3000 the day after, then removed as a real practical limit entirely (2026-08-12, explicit user
 // request: "increase the cap... to all the drivers - it's easily less actually because we have OA
 // ceilings per league"). GPRO's own market response is already inherently bounded by the token
 // account's league OA ceiling (per gpro-public-api.yml: a no-params request tops out at "the
 // maximum OA of the Token's account league") and by MARKET_PAGE_FETCH_MAX's page-crawl cap - so
 // the true candidate count is naturally bounded well below "the entire game", not literally
 // unbounded. This is now only a hard backstop against a runaway bug (duplicate merge failure,
 // parser loop, etc), set to match MARKET_PAGE_FETCH_MAX's own absolute ceiling (250 pages x 50
 // rows/page) rather than an arbitrary smaller number that could still silently truncate a real
 // market. `scanCandidatesFullStats` reports `.truncatedFrom` if this backstop is ever actually
 // hit, surfaced honestly (with live scan progress - see onProgress) rather than silently dropped.
 // Scanning thousands of profile pages takes real minutes; that's an accepted, communicated
 // tradeoff for actual completeness over speed, per this user's explicit preference.
 const MARKET_FULL_SCAN_MAX = 12500;

 // Fetches an arbitrary same-site page's HTML in the background (no navigation) so its DOM can be
 // parsed the same way as a real visit. Used by "Update All Data" to reach DriverProfile.asp/
 // TrackDetails.asp/Suppliers.asp without making the user actually click through to them.
 function fetchPageHTML(path) {
 return new Promise((resolve, reject) => {
 const url = `https://${getApiHost()}/${getLang()}/${path}`;
 GM_xmlhttpRequest({
 method: 'GET', url,
 // `timeout` must be set for the ontimeout handler below to ever fire - it was declared
 // without one until 2026-07-29, so background page fetches could hang indefinitely.
 timeout: NET_TIMEOUT_MS,
 onload(r) { (r.status >= 200 && r.status < 300) ? resolve(r.responseText) : reject(new Error(`HTTP ${r.status} fetching ${path}`)); },
 onerror() { reject(new Error(`Network error fetching ${path}`)); },
 ontimeout() { reject(new Error(`Timeout fetching ${path}`)); },
 });
 });
 }

 // Background-fetches and parses DriverProfile.asp/TrackDetails.asp/Suppliers.asp (the 3 pages that
 // only get scraped passively when the user happens to visit them) so "Update All Data" refreshes
 // their stale-fallback cache without requiring a manual visit. Driver ID and track ID are read from
 // links already present on gpro.asp itself (`DriverProfile.asp?ID=N`, `TrackDetails.asp?id=N`) -
 // both are always on the home page, so no extra request is needed to discover them.
 async function backgroundCaptureAuxPages(homeDoc) {
 const root = homeDoc || document;
 const results = { driver: false, track: false, suppliers: false, staff: false, weather: false, testing: false, td: false, neg: false, car: false };
 const driverLink = root.querySelector('a[href*="DriverProfile.asp?ID="]');
 const trackLink = root.querySelector('a[href*="TrackDetails.asp?id="]');
 const tdLink = root.querySelector('a[href*="TDProfile.asp"]');
 const driverId = driverLink && (driverLink.getAttribute('href').match(/ID=(\d+)/) || [])[1];
 const trackId = trackLink && (trackLink.getAttribute('href').match(/id=(\d+)/) || [])[1];
 const tdId = tdLink && (tdLink.getAttribute('href').match(/ID=(\d+)/i) || [])[1];

 const jobs = [];
 if (driverId) {
 // gpro.asp's driver link is always the account's OWN driver - remembered so a DriverProfile.asp
 // visit can tell the own profile from a scouted one (runPassiveCapture).
 GM_setValue('gpro_own_driver_id', driverId);
 jobs.push(fetchPageHTML(`DriverProfile.asp?ID=${driverId}`).then((html) => {
 const doc = new DOMParser().parseFromString(html, 'text/html');
 const d = parseDriverProfileDOM(doc);
 if (d) { setStaleData('/DriProfile', d); results.driver = true; }
 }).catch((e) => logError('background DriverProfile fetch failed:', e.message)));
 }
 if (trackId) {
 jobs.push(fetchPageHTML(`TrackDetails.asp?id=${trackId}`).then((html) => {
 const doc = new DOMParser().parseFromString(html, 'text/html');
 const t = parseTrackDetailsDOM(doc);
 if (t) { setStaleData('/TrackProfile', t); results.track = true; }
 }).catch((e) => logError('background TrackDetails fetch failed:', e.message)));
 }
 jobs.push(fetchPageHTML('Suppliers.asp').then((html) => {
 const doc = new DOMParser().parseFromString(html, 'text/html');
 const s = parseTyreSuppliersDOM(doc);
 if (s) { setStaleData('/TyreSuppliers', s); results.suppliers = true; }
 }).catch((e) => logError('background Suppliers fetch failed:', e.message)));
 // Car levels/wear/cash/upgrade options change after every race and every purchase - refreshed
 // here so analyses and the autopilot never run on the last visit's car.
 jobs.push(fetchPageHTML('UpdateCar.asp').then((html) => {
 const d = parseUpdateCarDOM(new DOMParser().parseFromString(html, 'text/html'));
 if (d && d.parts && d.parts.length) { cacheCarFromUpdateCar(d, getCachedCarData() || {}); results.car = true; }
 }).catch((e) => logError('background UpdateCar fetch failed:', e.message)));
 jobs.push(fetchPageHTML('StaffAndFacilities.asp').then((html) => {
 const doc = new DOMParser().parseFromString(html, 'text/html');
 const staff = parseStaffFacilitiesDOM(doc);
 if (staff) { setStaleData('/StaffAndFacilities', staff); results.staff = true; }
 }).catch((e) => logError('background StaffAndFacilities fetch failed:', e.message)));
 jobs.push(fetchPageHTML('Testing.asp').then((html) => {
 const doc = new DOMParser().parseFromString(html, 'text/html');
 const t = parseTestingDOM(doc);
 if (t) { setStaleData('/Testing', t); results.testing = true; }
 }).catch((e) => logError('background Testing fetch failed:', e.message)));
 // Qualify.asp carries the same weather forecast used on Qualify2/RaceSetup - fetching it here
 // means /Practice has a fallback even if the user hasn't opened a qualify page this race weekend.
 jobs.push(fetchPageHTML('Qualify.asp').then((html) => {
 const doc = new DOMParser().parseFromString(html, 'text/html');
 const w = parseWeatherDOM(doc);
 if (w) { setStaleData('/Practice', w); results.weather = true; }
 }).catch((e) => logError('background Qualify weather fetch failed:', e.message)));
 // TD profile: parse if link is visible on page
 if (tdId) {
 jobs.push(fetchPageHTML(`TDProfile.asp?ID=${tdId}`).then((html) => {
 const doc = new DOMParser().parseFromString(html, 'text/html');
 const td = parseTdProfileDOM(doc);
 if (td) { setStaleData('/TDProfile', td); results.td = true; }
 }).catch((e) => logError('background TDProfile fetch failed:', e.message)));
 }
 // NegotiationsOverview: parse sponsor/car-spot data
 jobs.push(fetchPageHTML('NegotiationsOverview.asp').then((html) => {
 const doc = new DOMParser().parseFromString(html, 'text/html');
 const neg = parseNegOverviewDOM(doc);
 if (neg) { setStaleData('/NegOverview', neg); results.neg = true; }
 }).catch((e) => logError('background NegotiationsOverview fetch failed:', e.message)));

 await Promise.allSettled(jobs);
 return results;
 }

 // Pre-caches avgSpeed/lapDistance (etc) for every track in the season, via Calendar.asp - so
 // estimateLapsPerWeatherPeriod() has real per-track data for WHICHEVER race comes up next,
 // instead of depending on the narrow "next race" link on gpro.asp having been background-
 // captured recently (backgroundCaptureAuxPages only ever knows about the single upcoming race).
 // Added 2026-07-27 per explicit user request: "this track information is there for every race,
 // which we pull from calendar... before every race we pull the actual race info". Runs at most
 // once per season (tracked via gpro_season_specs_cached_season) - track physical specs (lap
 // distance, corners, etc.) don't change race to race, so there's no reason to ever refetch a
 // track that's already cached. groupStr is the raw `/Menu` `group` field (e.g. "Amateur - 3")
 // needed for Calendar.asp's own Group query param.
 async function backgroundCacheSeasonTrackSpecs(groupStr) {
 if (!groupStr) return { attempted: 0, cached: 0 };
 const seasonKey = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.currentSeason) || 'unknown';
 const doneFor = GM_getValue('gpro_season_specs_cached_season', '');
 if (doneFor === `${seasonKey}|${groupStr}`) return { attempted: 0, cached: 0 };
 try {
 const calHtml = await fetchPageHTML(`Calendar.asp?Group=${encodeURIComponent(groupStr)}`);
 const calDoc = new DOMParser().parseFromString(calHtml, 'text/html');
 const races = parseCalendarDOM(calDoc);
 if (!races) return { attempted: 0, cached: 0 };
 const missing = races.filter(r => {
 const cached = getStaleData(`/TrackSpecs/${encodeURIComponent(r.name)}`);
 return !cached || !cached.data || cached.data.avgSpeed == null || cached.data.lapDistance == null;
 });
 let cachedCount = races.length - missing.length;
 if (missing.length) {
 const results = await mapLimit(missing, NET_CONCURRENCY, async (r) => {
 const html = await fetchPageHTML(`TrackDetails.asp?id=${r.id}`);
 const doc = new DOMParser().parseFromString(html, 'text/html');
 const t = parseTrackDetailsDOM(doc);
 if (t) { setStaleData(`/TrackSpecs/${encodeURIComponent(r.name)}`, t); return true; }
 return false;
 });
 cachedCount += results.filter(r => r.status === 'fulfilled' && r.value).length;
 }
 if (cachedCount >= races.length) GM_setValue('gpro_season_specs_cached_season', `${seasonKey}|${groupStr}`);
 return { attempted: missing.length, cached: cachedCount, total: races.length };
 } catch (e) { logError('background season track-specs fetch failed:', e.message); return { attempted: 0, cached: 0 }; }
 }

 // Resolves the effective wet/dry flag for a session dropdown (Q1/Q2). Auto-detects from the
 // weather widget (DOM rain icon first, forecast rain% as fallback) and keeps following that
 // detection on every page load UNTIL the user manually touches the dropdown at least once -
 // after that their choice sticks (tracked by a separate "_manual" flag) instead of being
 // silently overwritten by the auto-detect on the next reload.
 function resolveSessionWet(gmKey, autoValue) {
 const manual = GM_getValue(gmKey + '_manual', '0') === '1';
 if (manual) return GM_getValue(gmKey, '0') === '1';
 const val = autoValue === null || autoValue === undefined ? false : autoValue;
 GM_setValue(gmKey, val ? '1' : '0');
 return val;
 }
 function setSessionWetManual(gmKey, wet) {
 GM_setValue(gmKey, wet ? '1' : '0');
 GM_setValue(gmKey + '_manual', '1');
 }

  // Estimates Elite laps per 30-min weather period for THIS track (weather transitions land on
  // the same ABSOLUTE lap for every league, not a fraction of each race's distance). Derived per-
  // track from TrackDetails.asp "Average speed"/"Lap distance": lapTime = lapDistance/avgSpeed,
  // laps/period = 1800s/lapTime, then corrected by a single real calibration ratio (Losail:
  // formula ~22.2 vs user's ground-truth 20). Two-point derivation, not verified - revisit if a
  // different track falls outside the window. Falls back to the flat Losail constant when the
  // track details aren't available.
  const LAPS_PER_PERIOD_FALLBACK = 20;
 const LAPS_PER_PERIOD_CALIBRATION = 20 / ((1800 / (5.381 / 239.08 * 3600)));
 function estimateLapsPerWeatherPeriod(track) {
 let avgSpeed = track && parseFloat(track.avgSpeed);
 let lapDistance = track && parseFloat(track.lapDistance);
 // The currently-resolved `track` object (getDataDomOnly('/TrackProfile')) might be a stale
 // cache captured before avgSpeed/lapDistance were added to the parser, or might be API-sourced
 // (no DOM fallback for those two fields via the API path). Fall back to the season-wide
 // per-track cache (backgroundCacheSeasonTrackSpecs, keyed by track name) before giving up.
 if ((!avgSpeed || !lapDistance) && track && (track.trackName || track.name)) {
 const specs = getStaleData(`/TrackSpecs/${encodeURIComponent(track.trackName || track.name)}`);
 if (specs && specs.data) {
 avgSpeed = avgSpeed || parseFloat(specs.data.avgSpeed);
 lapDistance = lapDistance || parseFloat(specs.data.lapDistance);
 }
 }
 if (!avgSpeed || !lapDistance) return LAPS_PER_PERIOD_FALLBACK;
 const lapTimeSeconds = (lapDistance / avgSpeed) * 3600;
 if (!lapTimeSeconds || !isFinite(lapTimeSeconds)) return LAPS_PER_PERIOD_FALLBACK;
 const raw = 1800 / lapTimeSeconds;
 return Math.max(1, Math.round(raw * LAPS_PER_PERIOD_CALIBRATION));
 }

 // ============================================================
 // WEATHER STRATEGY
 // ============================================================
  function analyzeWeather(weather, totalLaps, lapsPerPeriod) {
  if (!weather) return null;
  const segs = [];
  for (let i = 1; i <= 4; i++) {
  const rL = weather[`raceQ${i}RainPLow`] || 0;
  const rH = weather[`raceQ${i}RainPHigh`] || 0;
  const tL = weather[`raceQ${i}TempLow`] || 0;
  const tH = weather[`raceQ${i}TempHigh`] || 0;
  const hL = weather[`raceQ${i}HumLow`] || 0;
  const hH = weather[`raceQ${i}HumHigh`] || 0;
  segs.push({ name: `Seg ${i}`, rainMax: Math.max(rL, rH), rainMin: Math.min(rL, rH), tempAvg: (tL + tH) / 2, humAvg: (hL + hH) / 2 });
  }
  // Forecast % = chance of rain during that 30-minute window (experienced manager via user,
  // 2026-12-25). Plan the MOST LIKELY scenario: a window is wet only when its expected probability
  // (midpoint of GPRO's printed range, e.g. "40% - 50%" -> 45%) is OVER 50%. The old unsourced
  // 40%-on-the-upper-bound cut-off planned Rain for 40-50% windows - the LESS likely outcome
  // (22 reached logged windows, incl. Portimao's 40-50%, had 0 rain laps). Windows that stay dry
  // but carry a rain chance are covered by the stay-out rain wait (rainWaitPlan) and the risk trim
  // (RISK_RAIN_WATCH), not by a wet plan. Consecutive same-condition windows merge into one phase;
  // transitions between phases are where the driver must pit for a compound change (dry<->wet).
  const RAIN_LIKELY_MIN = 50; // midpoint must be strictly above this
  segs.forEach(s => { s.rainMid = (s.rainMin + s.rainMax) / 2; s.rainLikely = s.rainMid > RAIN_LIKELY_MIN; });
  const maxRain = Math.max(...segs.map(s => s.rainMax));
  const avgTemp = segs.reduce((a, s) => a + s.tempAvg, 0) / segs.length;
  const startRainRisk = segs[0].rainMax;
  const isRainAllRace = segs.every(s => s.rainLikely);
  const segCondition = segs.map(s => s.rainLikely ? 'wet' : 'dry');
  // Window → lap mapping: GPRO's race forecast shows four 30-MINUTE windows (Start-0h30m …
  // 1h30m-2h), and wiki says weather periods are ABSOLUTE laps tied to Elite pace — each window is
  // a fixed number of laps per track (estimateLapsPerWeatherPeriod), NOT a quarter of the race's
  // lap count. The old totalLaps/4 split only lines up when a race lasts exactly 2h; a ~90-min
  // race (Portimao 66 laps ≈ 91 min) made each quarter ~22 min instead of 30, so rain arrived
  // several laps early — real bug: the Rain plan started at L18 instead of L21. Call sites pass
  // the per-track laps/period; flat Losail fallback otherwise. Window 4 extends to the final lap
  // (a race past 2h keeps the last window's condition); windows the race never reaches are
  // dropped (a short race must not inherit rain from windows it doesn't run).
  const lpp = (lapsPerPeriod !== null && lapsPerPeriod !== undefined && lapsPerPeriod > 0 && isFinite(lapsPerPeriod)) ? Math.round(lapsPerPeriod) : LAPS_PER_PERIOD_FALLBACK;
  const segRange = (k) => {
  if (!(totalLaps > 0)) return { startLap: 0, endLap: 0, empty: false };
  const sL = k * lpp + 1;
  const eL = k === 3 ? totalLaps : Math.min((k + 1) * lpp, totalLaps);
  return { startLap: sL, endLap: eL, empty: sL > eL };
  };
  const ranges = [0, 1, 2, 3].map(segRange);
  // Build phases: [{condition, segStart, segEnd, startLap, endLap, laps}]
  const phases = [];
  let i = 0;
  while (i < 4) {
  if (ranges[i].empty) break; // windows past the race end contribute no laps
  const cond = segCondition[i];
  let j = i;
  while (j < 4 && segCondition[j] === cond && !ranges[j].empty) j++;
  const startLap = ranges[i].startLap;
  const endLap = ranges[j - 1].endLap;
  const laps = endLap - startLap + (totalLaps > 0 ? 1 : 0);
  phases.push({ condition: cond, segStart: i, segEnd: j - 1, startLap, endLap, laps: Math.max(0, laps) });
  i = j;
  }
  // Transitions: the lap where condition changes (pit stop required for compound change)
  const transitions = [];
  for (let t = 1; t < phases.length; t++) {
  transitions.push({ lap: phases[t].startLap, from: phases[t-1].condition, to: phases[t].condition });
  }
  let raceType;
  if (phases.length === 1 && phases[0].condition === 'dry') raceType = 'dry';
  else if (phases.length === 1 && phases[0].condition === 'wet') raceType = 'wet';
  else raceType = 'mixed';
  // Number of compound changes needed (pit stops for tyres only, not fuel)
  const tyreStops = transitions.length;
  const raceProfile = { type: raceType, phases, transitions, tyreStops, drySegments: segCondition.map((c,i) => c === 'dry' ? i : -1).filter(i => i >= 0), wetSegments: segCondition.map((c,i) => c === 'wet' ? i : -1).filter(i => i >= 0) };
  return { segs, maxRain, avgTemp, startRainRisk, commitRain: segs[0].rainLikely, isRainAllRace, raceProfile, lapsPerPeriod: lpp };
  }

 // ============================================================
 // MIXED-CONDITION HELPERS
 // For races with multiple dry/wet transitions (e.g. Dry→Wet→Dry→Wet).
 // These compute fuel and tyre adjustments based on the raceProfile.
 // ============================================================

 // Compute total fuel for a mixed-condition race by splitting across dry/wet phases.
 // wetFuelPerKm is higher than dry — each phase uses its own consumption rate.
 function calcMixedRaceFuel(raceProfile, totalLaps, fuelPerLapDry, fuelPerLapWet) {
 if (!raceProfile || raceProfile.type === 'dry') {
 return { totalFuel: Math.ceil(fuelPerLapDry * totalLaps * 1.03), dryLaps: totalLaps, wetLaps: 0, fuelDry: fuelPerLapDry * totalLaps, fuelWet: 0 };
 }
 if (raceProfile.type === 'wet') {
 return { totalFuel: Math.ceil(fuelPerLapWet * totalLaps * 1.03), dryLaps: 0, wetLaps: totalLaps, fuelDry: 0, fuelWet: fuelPerLapWet * totalLaps };
 }
 // Mixed: sum fuel across each phase
 let dryLaps = 0, wetLaps = 0, fuelDry = 0, fuelWet = 0;
 raceProfile.phases.forEach(p => {
 if (p.condition === 'dry') { dryLaps += p.laps; fuelDry += fuelPerLapDry * p.laps; }
 else { wetLaps += p.laps; fuelWet += fuelPerLapWet * p.laps; }
 });
  const totalFuel = Math.ceil((fuelDry + fuelWet) * 1.03);
  return { totalFuel, dryLaps, wetLaps, fuelDry: Math.round(fuelDry), fuelWet: Math.round(fuelWet), fuelPerLapDry, fuelPerLapWet };
  }

  // Builds a feasible per-stint fuel plan for ANY race (dry, wet, or mixed), phase-aware.
  // Each stint's fuel = Σ over its laps of the phase-appropriate rate (wet = dry x wetFuelRatio) ×
  // safety margin, so a wet-then-dry race sizes the wet opening stint by the WET rate and later
  // dry stints by the DRY rate. Mandatory tyre-transition stops are always included; extra fuel
  // stops are inserted (bisecting the longest stint) whenever a non-start stint's phase-aware fuel
  // need exceeds TANK_MAX — so the numbers shown are actually enterable in-game. v6.25.0.
  // Convention (v6.27.7): internally bounds = [1, ...stint start laps..., laps+1]; stint i covers
  // laps [bounds[i], bounds[i+1]-1]. The RETURNED stopLaps are GPRO's own pit laps - the lap at
  // whose END the car pits ("Stop 1 (Lap 19)" in the race analysis) = bound - 1. The pit lap is
  // driven on the PREVIOUS stint's fuel; the stop + out-lap belong to the next stint. S113 R3
  // Austin proved the old convention wrong: we labelled stint 1 as laps 1-18 / stop @L19, but the
  // car drove lap 19 on its start fuel (lap 20 carried the 24s stop), so stint 1 was really 1-19.
  // Laps of fuel added before a forecast weather change. Own heuristic: 3 until races are logged
  // with their planned change laps; then the largest gap seen between a planned and the real change
  // lap + 2 (S113 R11 Las Vegas: planned dry from L19, really from L20). Capped at 10.
  const WEATHER_MARGIN_MIN = 3;
  function weatherChangeEvidence() {
  const errs = [];
  getRaceLog().forEach((rec) => {
  const plan = rec.forecast && rec.forecast.plan, ev = rec.rainEvidence;
  if (!plan || !plan.weatherChanges || !plan.weatherChanges.length || !ev || !ev.wetLapList || !(rec.laps > 0)) return;
  const wet = new Set(ev.wetLapList), real = [];
  for (let l = 2; l <= rec.laps; l++) if (wet.has(l) !== wet.has(l - 1)) real.push(l);
  plan.weatherChanges.forEach((p) => { errs.push(real.length ? Math.min(...real.map((a) => Math.abs(a - p))) : rec.laps); });
  });
  return { n: errs.length, maxErr: errs.length ? Math.max(...errs) : null };
  }
  function weatherChangeMarginLaps() {
  const ev = weatherChangeEvidence();
  return ev.maxErr == null ? WEATHER_MARGIN_MIN : Math.min(10, Math.max(WEATHER_MARGIN_MIN, ev.maxErr + 2));
  }
  function buildPhaseFuelPlan(laps, phases, transitionLaps, dryRate, wetRate, tyreStops) {
  const rateLap = (lap) => {
  if (phases && phases.length) { for (const p of phases) { if (lap >= p.startLap && lap <= p.endLap) return p.condition === 'wet' ? wetRate : dryRate; } }
  return dryRate;
  };
  // Fuel to cover inclusive lap range [from, to] (fill-TO level: GPRO "refills to" the entered
  // amount, topping up whatever is left). v6.27.7, from the S113 R3 Austin result:
  // - A stint WITH a pit after it gets its laps plus a sub-lap reserve (PIT_RESERVE_LAPS). GPRO
  //   pits at the end of the lap after which the fuel can't do another lap ("No more fuel was
  //   left" at 1%/2% in the tank) - so any margin >= one lap doesn't sit in the tank, it just
  //   carries the car a lap further and moves the pit. Austin's 6% first-stint margin (~1.1 laps)
  //   was exactly what covered lap 19, the lap the old convention forgot; arriving with 1% caused
  //   no slow lap. A half-lap reserve absorbs model error (Austin per-stint use ran within 1%)
  //   without shifting the planned pit lap.
  // - The LAST stint keeps LAST_STINT_SAFETY: there's no pit behind it, so a shortfall means an
  //   unplanned stop (S113 R2 Bremgarten ran its final fill close to dry).
  // - Pit-stint fills ROUND, not ceil (v6.28.0, S113 R4 Bucharest): at 2.57 L/lap the ceil's up to
  //   +1 L is ~0.4 lap on top of the half-lap reserve - the 107 L start fill ran exactly 41 laps
  //   (0% left) and pitted a lap after the planned L40.
  const LAST_STINT_SAFETY = 1.06;
  const PIT_RESERVE_LAPS = 0.5;
  const need = (from, to) => {
  if (to < from) return 0;
  let f = 0; for (let l = from; l <= to; l++) f += rateLap(l);
  return to >= laps ? Math.ceil(f * LAST_STINT_SAFETY) : Math.round(f + PIT_RESERVE_LAPS * rateLap(to + 1));
  };
const intLap = (l) => Math.max(1, Math.min(laps, Math.round(l)));
// Weather transitions are MANDATORY stops (compound change) — keep them always.
  const trans = (transitionLaps || []).slice().filter(t => t >= 2 && t < laps).map(intLap).sort((a, b) => a - b);
  // The caller's tyreStops ALREADY includes weather transitions for a dry compound in mixed
  // weather (the strategy's stop loop starts at minStopsM = transition count). So the number of
  // WEAR-only stops (the compound's own life-driven pits) = tyreStops minus transitions — otherwise
  // we'd seed the transition AND a separate wear stop at nearly the same lap, over-stopping.
  const wearOnly = Math.max(0, tyreStops - trans.length);
  // Seed the compound's own tyre-wear stops (evenly spaced) — ALWAYS, even when weather transitions
  // exist. A transition pit only covers the compound CHANGE; it does NOT extend a tyre set's life,
  // so a Soft set early in a long dry phase still needs its own wear stop even though a transition
  // exists later (real bug: one Soft set was asked to cover 43 dry laps because the very presence of
  // a transition suppressed all wear stops). A wear stop that lands within ~a third of a stint of a
  // transition is dropped, since that pit already changes tyres — don't force a double-stop soon after.
  const stintLaps = tyreStops > 0 ? Math.max(2, Math.round(laps / (tyreStops + 1))) : 0;
  let bounds = [1];
  const wearStops = [];
  if (wearOnly > 0 && laps > 0) {
  // Space the dry compound's wear stops across its DRY runtime only — spacing them over the full
  // race lets a trailing wet phase stretch the last dry stint beyond the compound's life (real bug
  // on a 57-lap race: Soft spaced over 57 laps put 24 dry laps on one Soft set). Walk the dry
  // phases (or the whole race when entirely wet) and place stop k at the point where cumulative
  // dry-lap distance reaches k·(total/(wearOnly+1)).
  const dryPhases = (phases || []).filter(p => p.condition === 'dry');
  const spans = (dryPhases.length > 0) ? dryPhases : [{ startLap: 1, endLap: laps, laps }];
  const totalSpan = spans.reduce((s, p) => s + p.laps, 0);
  for (let k = 1; k <= wearOnly; k++) {
  const target = (k * totalSpan) / (wearOnly + 1);
  let phaseIdx = 0, running = 0;
  // Cumulative walk - must stop at the first span that contains the target. Without the break, a
  // LATER span shorter than the target re-matched against the un-advanced running total and
  // pushed phaseIdx past the end, silently dropping the wear stop (dry 29 / wet 15 / dry 16 laps:
  // one dry set was planned for all 29 opening laps; found by a v6.27.7 harness run).
  for (let i = 0; i < spans.length; i++) { if (target > running + spans[i].laps) { running += spans[i].laps; phaseIdx = i + 1; } else break; }
  if (phaseIdx >= spans.length) break;
  const p = spans[phaseIdx];
  const off = Math.max(1, Math.round(target - running));
  const pitLap = intLap(p.startLap + Math.max(0, off - 1)); // last lap on this tyre set/fuel
  const bound = pitLap + 1; // next stint starts the lap after the pit lap
  if (pitLap >= 2 && pitLap < laps && !wearStops.includes(bound)) wearStops.push(bound);
  }
  }
  const nearTrans = (lap) => { for (const t of trans) { if (Math.abs(t - lap) <= Math.max(3, Math.floor(stintLaps / 3))) return true; } return false; };
  for (const w of wearStops) if (!nearTrans(w)) bounds.push(w);
  // GPRO pits for the weather at the END of the first lap on the changed track (S113 R11 Las Vegas:
  // dry from L20, "Stop 3 (Lap 20) Tyres change due to the weather change", Medium from L21) - so
  // the stint before a change also drives lap t, and the next stint starts at t+1.
  trans.forEach(t => bounds.push(Math.min(laps + 1, t + 1)));
 bounds.push(laps + 1);
 bounds = Array.from(new Set(bounds)).filter(b => b >= 1 && b <= laps + 1).sort((a, b) => a - b);
 for (let i = bounds.length - 1; i >= 1; i--) if (bounds[i] <= bounds[i - 1]) bounds.splice(i, 1);
  // Stint i covers [bounds[i], bounds[i+1]-1]; its length = bounds[i+1] - bounds[i].
  // Iteratively bisect the longest stint whose phase-aware fuel need exceeds the tank. The START
  // stint is included since v6.27.7 - start fuel is a recommendation typed into Q2 (same 180L
  // tank), not a committed value to plan around; a 70-lap/1-stop harness plan asked for 213L at the
  // start. Only over-tank stints are candidates (the old pick could choose a longer stint that fit).
  let guard = 200;
  const stintOver = (i) => need(bounds[i], bounds[i + 1] - 1) > TANK_MAX;
  while (guard-- > 0) {
  let li = -1, longest = 0;
  for (let i = 0; i < bounds.length - 1; i++) { const len = bounds[i + 1] - bounds[i]; if (stintOver(i) && len > longest) { longest = len; li = i; } }
    if (li < 0) break;
    const mid = bounds[li] + Math.floor((bounds[li + 1] - bounds[li]) / 2);
    if (mid <= bounds[li]) break;
    bounds.splice(li + 1, 0, intLap(mid));
    bounds = Array.from(new Set(bounds)).sort((a, b) => a - b);
    for (let i = bounds.length - 1; i >= 1; i--) if (bounds[i] <= bounds[i - 1]) bounds.splice(i, 1);
  }
  // Every bound after lap 1 and before the sentinel is a stint start; GPRO's pit lap is the lap before it.
  const stopLaps = bounds.slice(1, -1).map(b => b - 1);
   const stintFuels = [];
   // A stint that ends at a FORECAST weather change carries weatherChangeMarginLaps() more laps of
   // fuel at its own condition's rate: the change lap is a forecast, and if the weather holds on a
   // little longer the car runs dry first and pits for fuel, then pits AGAIN for the weather (S113
   // R11 Las Vegas: rain lasted to L19, one lap past the plan, the 30 L fill ran out on L19 and the
   // weather pit came on L20 - two stops in two laps, ~30 s). Extra fuel there costs only weight:
   // the weather pit refills TO the next level anyway.
   const margin = weatherChangeMarginLaps();
   for (let i = 0; i < bounds.length - 1; i++) {
   const to = bounds[i + 1] - 1;
   let f = need(bounds[i], to);
   if (to < laps && trans.indexOf(bounds[i + 1] - 1) !== -1) {
   let extra = 0; for (let k = 1; k <= margin; k++) extra += rateLap(Math.max(bounds[i], to - k + 1));
   f = Math.min(TANK_MAX, Math.round(f + extra));
   }
   stintFuels.push(f);
   }
   return { stopLaps, stints: stopLaps.length + 1, stintFuels };
   }

  // ---- rain at the start, but the first race window says it stops (v6.38.0) ----
  // Q2's weather IS the race-start weather (wiki "Weather"). Wiki: with 0% in a window, "if it is
  // already raining, you can be sure that it will stop raining during the period" (after 1 to 29
  // min). GPRO Newbie Guide: rain in Q2 + a very low first-window chance means the rain stops,
  // "usually after a few laps" - start on Rain and pit early, or start on dry tyres and "lose a
  // little time at the beginning of the race but not have to make a pit stop". A car started on dry
  // tyres in the rain is NOT pitted for Rain: rain at the start never "starts" (forum TopicId 27349).
  // Default = dry start (the guide's no-stop option, and what the user's league rivals ran at S113 R7
  // Brands Hatch). Once the log holds wet starts like this, the choice is re-made from data: dry wins
  // while (median laps until the rain stopped) x (dry-tyre minus Rain-tyre wet penalty) < pit time.
  const WET_START_DRY_MAX = 1; // own cut-off: the forecast's lowest printed band, "0%-1%"
  function wetStartEvidence() {
  const stops = [];
  getRaceLog().forEach((r) => {
  const ev = r.rainEvidence, w = r.forecast && r.forecast.windows;
  if (ev && ev.startWet && ev.rainStopLap && w && w[0] && w[0].rainMax <= WET_START_DRY_MAX) stops.push(ev.rainStopLap - 1);
  });
  return { n: stops.length, medianLaps: stops.length ? medianOf(stops) : null };
  }
  function wetStartChoice(domWet, seg1RainMax, trackName) {
  if (!domWet || seg1RainMax == null || seg1RainMax > WET_START_DRY_MAX) return null;
  const ws = wetStartEvidence();
  const pe = rainPolicyEvidence();
  const gt = trackName ? lookupGappTrack(trackName, 'trackData') : null;
  const measured = pitLossEvidence();
  const pitSec = measured ? measured.median : (gt && gt.values ? gt.values[10] : null);
  let startDry = true, basis = 'guide';
  if (ws.medianLaps != null && pe.dryTyrePenalty != null && pe.rainTyrePenalty != null && pitSec) {
  startDry = ws.medianLaps * (pe.dryTyrePenalty - pe.rainTyrePenalty) < pitSec;
  basis = 'log';
  }
  return { startDry, basis, ws, pe, pitSec, seg1RainMax };
  }
  // The race-start wet state the PLAN uses: rain at the start that stops in window 1 with a dry start
  // chosen counts as a dry race (no weather pit, dry start tyre).
  function plannedStartWet(domWet, seg1RainMax, trackName) {
  const c = wetStartChoice(domWet, seg1RainMax, trackName);
  return c ? !c.startDry : !!domWet;
  }
  function wetStartLine(c) {
  if (!c) return '';
  const ev = c.ws.n ? ` Your log: ${c.ws.n} wet start${c.ws.n !== 1 ? 's' : ''} like this, rain stopped after ~${c.ws.medianLaps} lap${c.ws.medianLaps !== 1 ? 's' : ''}.` : ' Your log has no wet start like this yet - measured after the race.';
  const head = c.startDry
  ? `🌦 Rain at the start (Q2 box), but the first 30 min forecast ${c.seg1RainMax <= 0 ? '0%' : '0-1%'}: the rain stops early (wiki), usually after a few laps (GPRO Newbie Guide). Start on dry tyres - you lose a little time while it rains but make no weather pit.`
  : `🌧 Rain at the start, first 30 min forecast ${c.seg1RainMax}% - start on Rain: your log says the early stop costs less than the laps lost on dry tyres in the rain.`;
  return `<div style="font-size:9px;color:#9ca3af;margin-top:4px;">${head}${ev} Own rule from the wiki/guide${c.basis === 'log' ? ' + your log' : ''}.</div>`;
  }

  // Shared race-profile resolution used by BOTH renderQualify (Q2 "First Stint Fuel") and
  // renderRaceSetup (Fuel & Tyre Strategy). GPRO's DOM weather widget (the Q2/Race-start box) is the
  // ground truth for whether the race STARTS wet, even when the forecast segments read dry. When the
  // widget says rain-at-start but the forecast profile is 'dry', split the single dry phase into
  // wet(1→transLap-1) + dry(transLap→end) so the tyre/fuel plan opens on Rain then pits for the dry
  // compound at the transition. Keeping this in ONE place guarantees Q2 and Race Setup agree — they
  // previously computed fuel plans from different wet-state sources and drifted.
  // ---- race-start weather vs the forecast's first window (v6.40.0) ----
  // The Q2/Race-start box IS the weather at the start (wiki "Weather"); the forecast % is the chance
  // rain STARTS in a window (forum 18300). So the first phase of the plan follows the start weather:
  //  - rain at the start, forecast dry: wet first, then dry (wet-start split; the stop lap is still the
  //    old unsourced 25% of the race - wetStartChoice usually turns these into dry starts anyway);
  //  - DRY at the start, first window(s) wet (S113 R10 Melbourne: dry box, 65-75/70-75/80-85/60-65%):
  //    dry until rain is expected to start, then wet. The advisor used to plan Rain from lap 1 while
  //    GPRO had set Medium for the start. Rain start lap = window start + (median fraction into the
  //    window where logged rain really started; 0.5 until any is logged - own assumption).
  function rainStartEvidence() {
  const fr = [];
  getRaceLog().forEach((r) => {
  const ev = r.rainEvidence, ws = r.forecast && r.forecast.windows;
  if (!ev || ev.startWet || !ev.wetLapList || !ev.wetLapList.length || !ws) return;
  const first = Math.min(...ev.wetLapList);
  const w = ws.find((x) => x.startLap != null && first >= x.startLap && first <= x.endLap);
  if (w && w.endLap >= w.startLap) fr.push((first - w.startLap) / (w.endLap - w.startLap + 1));
  });
  return { n: fr.length, frac: fr.length ? medianOf(fr) : 0.5 };
  }
  function applyRaceStartWeather(analyze, laps, startWet) {
  const rp = analyze && analyze.raceProfile;
  if (!rp || !rp.phases || !rp.phases.length || !(laps > 0) || startWet == null) return;
  const first = rp.phases[0];
  const wantStart = startWet ? 'wet' : 'dry';
  if (first.condition === wantStart) return;
  let cut;
  if (startWet) {
  cut = Math.round((1 / 4) * laps) + 1;
  } else {
  const lpp = analyze.lapsPerPeriod || LAPS_PER_PERIOD_FALLBACK;
  cut = first.startLap + Math.round(rainStartEvidence().frac * Math.min(lpp, first.laps));
  }
  cut = Math.max(2, Math.min(cut, first.endLap));
  const head = { condition: wantStart, startLap: 1, endLap: cut - 1, laps: cut - 1 };
  const rest = Object.assign({}, first, { startLap: cut, laps: first.endLap - cut + 1 });
  let phases = [head].concat(rest.laps > 0 ? [rest] : [], rp.phases.slice(1));
  // merge neighbours with the same condition (a wet start over a dry forecast)
  phases = phases.reduce((acc, p) => {
  const last = acc[acc.length - 1];
  if (last && last.condition === p.condition) { last.endLap = p.endLap; last.laps = last.endLap - last.startLap + 1; } else acc.push(Object.assign({}, p));
  return acc;
  }, []);
  rp.phases = phases;
  rp.transitions = phases.slice(1).map((p, k) => ({ lap: p.startLap, from: phases[k].condition, to: p.condition }));
  rp.tyreStops = rp.transitions.length;
  rp.type = phases.length === 1 ? phases[0].condition : 'mixed';
  rp.rainStartEstimated = !startWet;
  analyze.isRainAllRace = rp.type === 'wet';
  }

  function resolveRaceStartProfile(weather, totalLaps, raceStartWet, baseAnalyze) {
  const analyze = baseAnalyze || analyzeWeather(weather, totalLaps);
  if (raceStartWet === null || raceStartWet === undefined || !analyze) return { analyze, phases: (analyze && analyze.raceProfile && analyze.raceProfile.phases) || [], transitions: (analyze && analyze.raceProfile && analyze.raceProfile.transitions) || [] };
  analyze.commitRain = !!raceStartWet;
  applyRaceStartWeather(analyze, totalLaps, raceStartWet);
   return { analyze, phases: (analyze.raceProfile && analyze.raceProfile.phases) || [], transitions: (analyze.raceProfile && analyze.raceProfile.transitions) || [] };
   }


  // SINGLE source of truth for the per-stint race fuel plan. BOTH renderQualify (Q2 "First Stint
  // Fuel") and renderRaceSetup (Fuel & Tyre Strategy table) call THIS — never their own copies — so
  // the two pages can never disagree on stop laps, per-stint fuel, or the recommended start amount.
  // Inputs: laps, dryRate (L/lap), profile ({phases, transitions}), tyreStops (chosen compound's
  // stops), committedFuel (what the user typed in Q2, if read from the Race Setup DOM).
  // Returns { stopLaps, stops, stints, stintFuels, startRecommend, committedFuel, total } where
  // startRecommend is the phase-aware need for stint 1 (NOT the committed value — a committed value
  // that's too heavy is surfaced as a warning by the caller).
  // lockedStart: the start fuel GPRO has already fixed (Q2 driven - RaceSetup's FuelStart is
  // read-only and Confirm is enabled). Then stint 1 is whatever that fuel covers - GPRO pits at the
  // end of the last lap it can complete (Austin/Bucharest/Mexico) - and only the rest of the race is
  // planned, with enough stops that no remaining stint is longer than the strategy's own stint
  // length. v6.33.1 and earlier ignored it: after an 86 L Q2 at S113 R6 the race page was planned
  // for a 128 L start (1 stop, 131 L refuel) - a fill that couldn't reach the flag.
  // maxStintLaps: the chosen compound's lifeLaps. Without it the locked-start re-plan assumed every
  // stint is laps/(stops+1) long - a lower bound that added a stop (S113 R7 Brands Hatch dry start:
  // 68 L locked, 2-stop Hard -> 3 stops planned where 2 fit).
  // Drives the race as GPRO would with the fills ALREADY SAVED on Race Setup: stop k refills to
  // FuelStop k (0 = the previous stop's value, GPRO's own note), a stop comes when the fuel can't
  // do another lap, when the weather changes (wait-to-pit 0) or when a dry set reaches its usable
  // life. Returns the stops it would make - the advisor compares them with its own plan, so a saved
  // setup that can't reach the flag sensibly is flagged even though "submit once" leaves it alone.
  function simulateSavedFuel(laps, phases, dryRate, wetRate, startFuel, fills, lifeLaps) {
  const wetAt = (l) => (phases || []).some((p) => p.condition === 'wet' && l >= p.startLap && l <= p.endLap);
  let tank = startFuel || 0, k = 0, last = 0, setLaps = 0;
  const stops = [];
  for (let l = 1; l <= laps; l++) {
  const rate = wetAt(l) ? wetRate : dryRate;
  // weather pit at the end of the first changed lap (see buildPhaseFuelPlan)
  const change = l > 2 && wetAt(l - 1) !== wetAt(l - 2);
  const worn = !wetAt(l) && lifeLaps > 0 && setLaps >= lifeLaps;
  if (tank < rate || change || worn) {
  const f = (fills && fills[k]) > 0 ? fills[k] : last;
  last = f; k++;
  tank = Math.max(tank, Math.min(TANK_MAX, f));
  stops.push(l - 1); setLaps = 0;
  if (tank < rate) return { stops, ranOut: l, totalStops: stops.length };
  }
  tank -= rate; setLaps++;
  }
  return { stops, ranOut: null, totalStops: stops.length };
  }

  // dryLifeLaps: usable laps of the race's DRY compound. A wet-start race's chosen compound is Rain
  // (~57-lap life at Las Vegas), so sizing its dry phases by maxStintLaps put 32 dry laps on one
  // ~20-lap Medium set (S113 R11, live advisor: "Stop 2 19-50 Medium 158L").
  // The race plan checked against itself before it is shown as "the plan" or posted (v6.45.0): every
  // stint fits its tyre set's life (dry stints the dry compound's, wet stints Rain's), every fill
  // fits the tank and covers its stint, replaying the fills the way GPRO drives them gives the same
  // stops, and no boost sits on a locked start fuel. Both Las Vegas bugs (one Medium set for 32 laps;
  // boosts on 41 L) fail these. Returns a list of problems (empty = consistent).
  function racePlanProblems(p) {
  const out = [];
  const { laps, phases, fuel, fills, boosts, tyre } = p;
  if (!fuel || !fuel.stopLaps || !(laps > 0)) return out;
  const wetAt = (l) => (phases || []).some((ph) => ph.condition === 'wet' && l >= ph.startLap && l <= ph.endLap);
  const rain = tyre && tyre.results ? tyre.results.find((r) => r.isRain) : null;
  const dryLife = tyre && tyre.bestDry ? tyre.bestDry.lifeLaps : null, wetLife = rain ? rain.lifeLaps : null;
  const pits = fuel.stopLaps.slice().sort((a, b) => a - b);
  const starts = [1].concat(pits.map((x) => x + 1)), ends = pits.concat([laps]);
  starts.forEach((a, i) => {
  const b = ends[i];
  // laps on each kind of tyre in this stint (a weather change inside a stint is itself a planning error)
  let dry = 0, wet = 0;
  // the last lap of a stint that ends at a weather change is driven on the old tyres (GPRO pits at
  // the end of the first changed lap) - not a mix
  const lastL = b > a && wetAt(b) !== wetAt(b - 1) ? b - 1 : b;
  for (let l = a; l <= lastL; l++) { if (wetAt(l)) wet++; else dry++; }
  if (dry && wet) out.push(`stint ${i + 1} (L${a}-${b}) mixes dry and wet laps without a stop`);
  if (dry && dryLife > 0 && dry > dryLife + 1) out.push(`stint ${i + 1} runs ${dry} dry laps on one ${tyre.bestDry.name} set (life ~${dryLife})`);
  if (wet && wetLife > 0 && wet > wetLife + 1) out.push(`stint ${i + 1} runs ${wet} wet laps on one Rain set (life ~${wetLife})`);
  });
  (fills || []).forEach((f, i) => { if (f && f.fill > TANK_MAX) out.push(`refuel ${i + 1} is ${f.fill} L, over the ${TANK_MAX} L tank`); });
  if (fuel.lockedStart && (boosts || []).some((b) => b > 0 && b <= pits[0])) out.push(`boost lap inside the locked start-fuel stint (L1-${pits[0]})`);
  if (fills && p.dryRate > 0 && pits.length) {
  const start = fuel.lockedStart || (fuel.stintFuels && fuel.stintFuels[0]) || 0;
  const sim = simulateSavedFuel(laps, phases, p.dryRate, p.dryRate * (p.wetRatio || 1), start, fills.map((f) => (f ? f.fill : 0)), dryLife);
  if (sim.ranOut) out.push(`replaying the fills runs out of fuel on lap ${sim.ranOut}`);
  else if (sim.totalStops !== pits.length) out.push(`replaying the fills gives ${sim.totalStops} stops, the plan says ${pits.length}`);
  }
  return out;
  }

  function computeRaceFuelPlan(laps, dryRate, profile, tyreStops, committedFuel, lockedStart, maxStintLaps, wetRatio, dryLifeLaps) {
  const phases = (profile && profile.phases) || [];
  const transitions = (profile && profile.transitions) || [];
  const transLaps = transitions.map(tr => tr.lap);
  const dryLife = dryLifeLaps > 0 ? dryLifeLaps : maxStintLaps;
  if (dryLife > 0) {
  const need = transLaps.length + phases.filter((p) => p.condition === 'dry').reduce((n, p) => n + Math.max(0, Math.ceil(p.laps / dryLife) - 1), 0);
  tyreStops = Math.max(tyreStops || 0, need);
  }
  const wetRate = (dryRate || 2.4) * (wetRatio > 0 ? wetRatio : wetFuelRatio(null)); // wet laps burn less (wetFuelRatio)
  if (lockedStart > 0 && laps > 0) {
  const rateLap = (l) => { for (const p of phases) { if (l >= p.startLap && l <= p.endLap) return p.condition === 'wet' ? wetRate : dryRate; } return dryRate; };
  let used = 0, pit1 = 0;
  while (pit1 < laps && used + rateLap(pit1 + 1) <= lockedStart) { used += rateLap(pit1 + 1); pit1++; }
  if (pit1 >= laps) return { stopLaps: [], stops: 0, stints: 1, stintFuels: [lockedStart], startRecommend: lockedStart, committedFuel: lockedStart, lockedStart };
  pit1 = Math.max(1, pit1);
  // A weather change before the locked fuel runs out is the first stop: GPRO pits for it (wait 0)
  // and refuels there (S113 R10 Melbourne: dry start, rain expected ~L11, 87 L would reach ~L20).
  const earlyTrans = transLaps.filter((l) => l > 1 && l < pit1);
  if (earlyTrans.length) pit1 = Math.min(...earlyTrans); // weather pit = end of the first changed lap
  const rem = laps - pit1;
  const strategyStint = maxStintLaps > 0 ? maxStintLaps : Math.ceil(laps / Math.max(1, (tyreStops || 0) + 1));
  const remStops = Math.max((tyreStops || 0) - 1, Math.ceil(rem / strategyStint) - 1, 0);
  const shift = (l) => l - pit1;
  const subPhases = phases.filter((p) => p.endLap > pit1).map((p) => Object.assign({}, p, { startLap: Math.max(1, shift(p.startLap)), endLap: shift(p.endLap), laps: shift(p.endLap) - Math.max(1, shift(p.startLap)) + 1 }));
  // Every weather transition after the fuel pit stays a stop: with "wait to pit" 0 GPRO pits when
  // the track changes, whatever fuel is left. v6.38.1 merged a transition within a third of a stint
  // into the fuel pit - but that pit happens BEFORE the change, on the old tyres, so the plan never
  // switched compound (S113 R11 Las Vegas: 41 L locked -> pit L11 in the rain, rain stops ~L19,
  // advisor kept Rain to L34). Only a transition ON the stint boundary is the same stop.
  const subTrans = transLaps.filter((l) => l > pit1).map(shift);
  let sub = null;
  // Stops for the rest = its weather changes + the wear stops each DRY phase needs on its own (a tyre
  // set's life is per set: 32 dry laps after the Las Vegas switch need 2 Medium sets at ~20-23 laps).
  const dryWear = subPhases.filter((p) => p.condition === 'dry').reduce((n, p) => n + Math.max(0, Math.ceil(p.laps / (dryLife > 0 ? dryLife : strategyStint)) - 1), 0);
  const remAll = Math.max(remStops, subTrans.length + dryWear);
  try { sub = buildPhaseFuelPlan(rem, subPhases, subTrans, dryRate || 2.4, wetRate, remAll); } catch (e) { logDebug('[GPRO][Fuel] locked-start remainder failed: ' + e.message); }
  if (sub && sub.stintFuels) {
  const stopLaps = [pit1].concat(sub.stopLaps.map((l) => l + pit1));
  return { stopLaps, stops: stopLaps.length, stints: stopLaps.length + 1, stintFuels: [lockedStart].concat(sub.stintFuels), startRecommend: lockedStart, committedFuel: lockedStart, lockedStart };
  }
  }
  let plan = null;
  try {
  plan = buildPhaseFuelPlan(laps, phases, transLaps, dryRate || 2.4, wetRate, tyreStops);
  } catch (e) { logDebug('[GPRO][Fuel] buildPhaseFuelPlan failed: ' + e.message); }
  if (!plan || !plan.stopLaps || !plan.stintFuels) {
  // Planner failed - even split across the chosen compound's stint count. (A zero-stop plan is
  // NOT routed here any more: its single stint is a last stint and gets the planner's last-stint
  // margin, instead of this path's flat 1.03.) stopLaps here are GPRO pit laps like the planner's.
  const stintsSimple = Math.max(1, (tyreStops || 0) + 1);
  const needTotal = (dryRate || 2.4) * laps * 1.03;
  const perStint = Math.ceil(needTotal / Math.max(1, stintsSimple));
  const stopLapsSimple = [];
  for (let i = 1; i < stintsSimple; i++) stopLapsSimple.push(Math.round((laps / stintsSimple) * i));
  const stintFuelsSimple = [];
  for (let i = 0; i < stintsSimple; i++) stintFuelsSimple.push(perStint);
  return { stopLaps: stopLapsSimple, stops: stopLapsSimple.length, stints: stintsSimple, stintFuels: stintFuelsSimple, startRecommend: committedFuel || perStint, committedFuel: committedFuel || null };
  }
  const stops = plan.stops !== undefined ? plan.stops : plan.stopLaps.length;
  const startRecommend = (plan.stintFuels && plan.stintFuels[0]) ? plan.stintFuels[0] : (committedFuel || 0);
  return { stopLaps: plan.stopLaps, stops, stints: stops + 1, stintFuels: plan.stintFuels, startRecommend, committedFuel: committedFuel || null };
  }



 // ============================================================
 // TYRE STRATEGY (based on real GPRO mechanics)
 // Formula: Total Lost Time = TCD + FLD + Pits
 // TCD = Tyre Compound Degradation (time lost running on worn tyres)
 // FLD = Fuel Load Degradation (time lost carrying fuel weight)
 // Pits = pit lane loss × stops + refueling time
 //
 // CTR (Clear Track Risk) multiplies tyre wear rate:
 // wearMult = 1 + CTR / 50 (CTR=0 → 1.0x, CTR=30 → 1.6x)
 //
 // Factors: track wear, supplier durability, driver attributes,
 // car suspension, temperature vs supplier peak temp, CTR
 // ============================================================
 function calcTyreStrategy(track, testing, weather, car, driver, supplier, ctr, domRaceWet) {
 const laps = track ? parseInt(track.laps) || 0 : 0;
 const pitLoss = track ? parseFloat(track.timeInOutPits) || 20 : 20;
 const consStr = track ? track.fuelConsumption : 'Medium';
 const wearStr = track ? track.tyreWear : 'Medium';
 const trackTempAvg = weather ? ((weather.raceQ1TempLow + weather.raceQ1TempHigh) / 2 || 25) : 25;
 const ctrValue = ctr || 0;

 // === FUEL PER LAP ===
 let fuelPerLap = null;
 if (testing && testing.stintsDone && testing.stintsDone.length > 0) {
 const last = testing.stintsDone[testing.stintsDone.length - 1];
 const fs = parseInt(last.setFuel) || 0;
 const fl = parseInt(last.fuelLeft) || 0;
 const ld = parseInt((last.lapsDone || '0/0').split('/')[0]) || 1;
 if (fs > fl && ld > 0) fuelPerLap = (fs - fl) / ld;
 }
  if (!fuelPerLap) {
  // Prefer GAPP's per-track fuel-per-km data (real number for the actual track) over the
  // Very Low..Very High bucket guess. Use the WET fuel rate when rain is committed at race
  // start (wet tyres + rain track = higher fuel consumption) - the dry index (6) was always
  // used here before, which under-fuelled rain-all-race races that fell back to this legacy
  // path (unknown supplier / GAPP unavailable). Confirmed: GAPP index 7 is wetFuelPerKm.
   const analyze = analyzeWeather(weather, 0);
   // Use DOM widget rain state when provided (overrides forecast-based commitRain)
   const rainCommitted = domRaceWet !== null && domRaceWet !== undefined ? !!domRaceWet : !!(analyze && analyze.commitRain);
  const gappTrack = lookupGappTrack(track && track.trackName, 'trackData');
  const fuelIdx = rainCommitted ? 7 : 6;
  fuelPerLap = gappTrack ? gappTrack.values[fuelIdx] * gappTrack.values[13] : (FUEL_BASE[consStr] || 2.4);
  const driConc = driver ? numOrDefault(driver.concentration, 100) : 100;
  const driAggr = driver ? numOrDefault(driver.aggressiveness, 50) : 50;
  const driExp = driver ? numOrDefault(driver.experience, 50) : 50;
  const driTech = driver ? numOrDefault(driver.techInsight, 50) : 50;
  fuelPerLap *= (1.0 - (driConc - 100) * 0.001)
  * (1.0 + (driAggr - 50) * 0.002)
  * (1.0 - (driExp - 50) * 0.001)
  * (1.0 - (driTech - 50) * 0.001);
  if (car) {
  const engLvl = parseInt(car.lvlEngine) || 1;
  fuelPerLap *= (1.0 - (engLvl - 1) * 0.005);
  }
 }

 // === TYRE WEAR MULTIPLIER ===
 // Base from track wear rating
 let baseWearMult = WEAR_MULTIPLIERS[wearStr] || 1.0;

 // Supplier durability (1-8): higher = more durable = tyres last longer
 const supDurability = supplier ? (parseInt(supplier.durability) || 4) : 4;
 const supDurabilityMult = 0.7 + (supDurability - 1) * 0.086;

 // Temperature effect: deviation from supplier peak temp increases wear
 const supPeakTemp = supplier ? (parseInt(supplier.peakTemperature) || 25) : 25;
 const tempDeviation = Math.abs(trackTempAvg - supPeakTemp);
 const tempMult = 1.0 + tempDeviation * 0.008;

 // Driver factors
 const driAggr = driver ? numOrDefault(driver.aggressiveness, 50) : 50;
 const driExp = driver ? numOrDefault(driver.experience, 50) : 50;
 const driWeight = driver ? numOrDefault(driver.weight, 75) : 75;
 const aggrWearFactor = 1.0 + (driAggr - 50) * 0.004;
 const expWearFactor = 1.0 - (driExp - 50) * 0.002;
 const weightFactor = 1.0 + (driWeight - 75) * 0.002;

 // Car suspension level (higher = less wear)
 const suspLevel = car ? (parseInt(car.lvlSusp) || 1) : 1;
 const suspFactor = 1.0 - (suspLevel - 1) * 0.008;

 // CTR multiplier: higher CTR = more aggressive driving = faster wear
 // CTR=0 → 1.0x, CTR=30 → 1.6x (calibrated by Tushant Sharma)
 const ctrMult = 1.0 + ctrValue / 50;

 // Combined wear multiplier
 const combinedWearMult = baseWearMult * supDurabilityMult * tempMult *
 aggrWearFactor * expWearFactor * weightFactor * suspFactor * ctrMult;

 // === COMPOUND ANALYSIS ===
 const results = [];

  // Total race fuel with 3% safety margin — use mixed calculation when available
  const analyzeM = analyzeWeather(weather, laps, estimateLapsPerWeatherPeriod(track));
  const raceProfileM = analyzeM ? analyzeM.raceProfile : null;
  let totalFuel;
  if (raceProfileM && raceProfileM.type === 'mixed') {
  const wetFuelMult = wetFuelRatio(track && track.trackName); // wet laps burn less (wetFuelRatio)
  const fpLapDry = fuelPerLap || (FUEL_BASE[consStr] || 2.4);
  const fpLapWet = fpLapDry * wetFuelMult;
  totalFuel = calcMixedRaceFuel(raceProfileM, laps, fpLapDry, fpLapWet).totalFuel;
  } else {
  totalFuel = Math.ceil(fuelPerLap * laps * 1.03);
  }

 const compoundWearRates = D.tyreConstants?.compoundWearRates || {
 'Extra Soft': 5.65, 'Soft': 4.10, 'Medium': 3.02, 'Hard': 2.23, 'Rain': 3.50,
 };
 // Enhance with scraped tyre compound factors (from gprohub.net) if available
 // Lower factor = faster wear. Convert factor to effective wear rate adjustment
 if (D.tyreCompoundFactors) {
  for (const [name, info] of Object.entries(D.tyreCompoundFactors)) {
   if (compoundWearRates[name] !== undefined) {
    // Factor 0.998 = fast wear (ES), 0.9959 = slow wear (Hard)
    // Map factor range to wear rate multiplier: 0.998→1.3, 0.996→1.0, 0.995→0.8
    const factorM = 1.0 + (info.factor - 0.996) * 150;
    compoundWearRates[name] = compoundWearRates[name] * factorM;
   }
  }
 }
 const CTR_WEAR_ADD = D.tyreConstants?.ctrWearAdd ?? 0.01;
 const compoundSpeedDelta = D.tyreConstants?.compoundSpeedDelta || {
 'Extra Soft': -1.5, 'Soft': -0.8, 'Medium': 0, 'Hard': 0.5, 'Rain': 0,
 };

 for (const name of Object.keys(COMPOUNDS)) {
 const isRain = name === 'Rain';

 // Base wear rate for this compound
 const baseWearRate = compoundWearRates[name] || 3.0;

 // Calculate effective wear rate per lap
 // wearPerLap = baseWearRate × combinedWearMult + CTR effect
 const wearPerLap = (baseWearRate * combinedWearMult) + (ctrValue * CTR_WEAR_ADD);

 // Determine optimal number of stops
 // Strategy: pit when tyre wear reaches threshold (e.g., 15%)
 // Final wear = 100 - (wearPerLap × lapsPerStint)
 // We want final wear >= 15% for optimal performance
 let bestTotal = Infinity;
 let bestConfig = null;

  // Try different stop strategies (0 to 6 stops)
  // Mixed conditions: dry compounds must include weather-transition stops
  const weatherStopsM = raceProfileM ? raceProfileM.transitions.length : 0;
  const minStopsM = (!isRain && weatherStopsM > 0) ? weatherStopsM : 0;
  for (let stops = minStopsM; stops <= 6; stops++) {
 const stints = stops + 1;
 const lapsPerStint = Math.ceil(laps / stints);

 // Calculate final wear for this stint length
 const finalWear = 100 - (wearPerLap * lapsPerStint);

 // If final wear is too low, this strategy won't work
 // (tyres would be too worn, causing slow laps or DNF)
 if (finalWear < 5 && stops < 6) continue;

 // Fuel per stint
 const fuelPerStint = Math.ceil(totalFuel / stints);
 if (fuelPerStint > TANK_MAX) continue;

  // === TCD: Tyre Compound Degradation ===
  // TCD increases as final wear decreases (more time on worn tyres)
  // TCD = 0 when final wear is high, increases as wear approaches 0
  // Use scraped supplier compoundDiff if available (from gprohub.net)
  const supplierCompoundDiff = (supplier && D.tyreSuppliers)
   ? (D.tyreSuppliers.find(s => s.name === supplier.name)?.compoundDiff || 0)
   : 0;
  const wearPenalty = Math.max(0, (100 - finalWear) / 100);
  const speedDelta = compoundSpeedDelta[name] || 0;
  const tcd = stops * wearPenalty * Math.abs(speedDelta) * 2 + (supplierCompoundDiff * laps * 0.1);

 // === FLD: Fuel Load Degradation ===
 // FLD = fuel weight penalty per lap × total laps
 const avgFuelLoad = fuelPerStint / 2;
 const fldPerLap = (avgFuelLoad * 0.75 * 0.03) / TANK_MAX * 100;
 const fld = fldPerLap * laps;

 // === PITS: Pit stop time loss ===
 const refuelTimePerStop = fuelPerStint * 0.1;
 const pits = stops * (pitLoss + refuelTimePerStop);

 // Total time lost
 const total = tcd + fld + pits;

 if (total < bestTotal) {
 bestTotal = total;
 bestConfig = {
 stops,
 fuelPerStint,
 stints,
 lapsPerStint,
 tcd,
 fld,
 pits,
 total,
 finalWear: Math.max(0, finalWear),
 };
 }
 }

  if (bestConfig) {
  const res = {
  name,
  stops: bestConfig.stops,
  fuelPerStint: bestConfig.fuelPerStint,
  stints: bestConfig.stints,
  lapsPerStint: bestConfig.lapsPerStint,
  total: bestConfig.total.toFixed(1),
  tcd: bestConfig.tcd.toFixed(1),
  fld: bestConfig.fld.toFixed(1),
  pits: bestConfig.pits.toFixed(1),
  finalWear: bestConfig.finalWear.toFixed(1),
  isRain,
  };
  // Attach mixedFuelInfo for dry compounds in mixed races
  if (!isRain && raceProfileM && raceProfileM.type === 'mixed') {
  const wetFuelMult = wetFuelRatio(track && track.trackName);
  const fpLapDry = fuelPerLap || (FUEL_BASE[consStr] || 2.4);
  const fpLapWet = fpLapDry * wetFuelMult;
  res.mixedFuelInfo = calcMixedRaceFuel(raceProfileM, laps, fpLapDry, fpLapWet);
  }
  results.push(res);
  }
 }

 return finalizeTyreStrategy(results, weather, trackTempAvg, laps, pitLoss, fuelPerLap, totalFuel, combinedWearMult, ctrValue, supplier, supDurability, supPeakTemp, 'own', domRaceWet, track);
 }

 // Shared "pick the best strategy" tail, used by both the legacy calibrated model above and
 // the GAPP-formula model below - keeps the recommendation logic in exactly one place.
 function finalizeTyreStrategy(results, weather, trackTempAvg, laps, pitLoss, fuelPerLap, totalFuel, combinedWearMult, ctrValue, supplier, supDurability, supPeakTemp, source, domRaceWet, track) {
 // Sort by total lost time (lower = better)
 results.sort((a, b) => parseFloat(a.total) - parseFloat(b.total));

 const dryResults = results.filter(r => !r.isRain);
 const bestDry = dryResults[0];
 const bestWet = results.find(r => r.isRain);

  // === FINAL RECOMMENDATION ===
  // laps + per-track laps/period: raceProfile phase laps must be real window boundaries (without
  // them transitions rendered as phantom "lap 0" and windows followed the quarter split).
  const analyze = analyzeWeather(weather, laps, estimateLapsPerWeatherPeriod(track));
  // Use DOM widget rain state when provided (overrides forecast-based commitRain)
  if (domRaceWet !== null && domRaceWet !== undefined && analyze) {
  analyze.commitRain = !!domRaceWet;
  // Race-start weather (DOM widget) decides the first phase, both ways (applyRaceStartWeather)
  applyRaceStartWeather(analyze, laps, domRaceWet);
  }
  let finalRec;
  let recReason;

  if (analyze && analyze.commitRain) {
  // DOM says rain at start — but check if the race is actually wet→dry (rain stops later).
  // If so, recommend starting on Rain and pitting for dry when rain ends.
  if (analyze.raceProfile && analyze.raceProfile.type === 'mixed' && analyze.raceProfile.transitions.length > 0) {
  finalRec = bestWet ? bestWet.name : 'Rain';
  // tr.lap is the first lap of the new condition; the pit is at the END of the lap before it -
  // the same GPRO pit-lap convention the fuel plan's @L labels use (v6.27.7).
  const transDesc = analyze.raceProfile.transitions.map(tr => `the end of lap ${Math.max(1, tr.lap - 1)}`).join(', ');
  recReason = `Rain at start — start on ${finalRec}, pit for dry at ${transDesc} when rain stops`;
  } else {
  finalRec = bestWet ? bestWet.name : (results.length ? results[0].name : 'Rain');
  recReason = `Rain expected at race start (${analyze.startRainRisk}%) - Rain tyres mandatory`;
  }
  } else if (analyze && analyze.raceProfile && analyze.raceProfile.type === 'mixed') {
  // Mixed: race starts dry but rain arrives later — start on best dry, plan pit for transitions
  finalRec = bestDry ? bestDry.name : 'Medium';
  const transDesc = analyze.raceProfile.transitions.map(tr => `lap ${tr.lap}`).join(', ');
  recReason = `Start on ${finalRec} (dry start) — rain transitions at ${transDesc}, pit for Rain at first transition`;
  } else if (analyze && analyze.maxRain >= 30) {
  finalRec = `${bestDry.name}`;
  recReason = `Start on ${bestDry.name} (dry at start) - rain risk in later windows (up to ${analyze.maxRain}%); the plan runs dry and stays out if it's a shower`;
  } else if (analyze && analyze.maxRain >= 15) {
 finalRec = `${bestDry.name}`;
 recReason = `Low rain risk (${analyze.maxRain}%) - ${bestDry.name} optimal`;
 } else {
 let tempRec = 'Medium';
 if (trackTempAvg < 10) tempRec = 'Extra Soft';
 else if (trackTempAvg < 20) tempRec = 'Soft';
 else if (trackTempAvg < 30) tempRec = 'Medium';
 else tempRec = 'Hard';

 if (bestDry.name === tempRec) {
 finalRec = bestDry.name;
 recReason = `Temperature check agrees (${trackTempAvg.toFixed(0)}°C → ${tempRec})`;
 } else {
 finalRec = bestDry.name;
 recReason = `Calculated: ${bestDry.name} (temp rule suggests ${tempRec} at ${trackTempAvg.toFixed(0)}°C)`;
 }
 }

 return {
 results,
 bestDry,
 bestWet,
 finalRec,
 recReason,
 laps,
 pitLoss,
 fuelPerLap: fuelPerLap.toFixed(2),
 totalFuel,
 trackTemp: trackTempAvg.toFixed(0),
 combinedWearMult: combinedWearMult !== null ? combinedWearMult.toFixed(2) : null,
 ctrValue,
 supplierInfo: supplier ? {
 name: supplier.name,
 durability: supDurability,
 peakTemp: supPeakTemp,
 } : null,
 source,
 };
 }

 // ============================================================
 // GAPP-DERIVED TYRE STRATEGY (calcs.py stopCalc/fuelLoadCalc/fuelTimeCalc/compoundCalc)
 // Uses the exact per-track stop-count formula (exponential decay across track wear/temp/
 // supplier/compound/suspension/driver) instead of our flat compound-wear-rate model. Falls
 // back to null (caller uses the legacy model) when track/driver/car/supplier data isn't
 // available, or the tyre supplier name isn't one GAPP has factors for.
 // ============================================================
 // Case/whitespace-insensitive dict lookup - GPRO's supplier names come from a live API field
 // we can't fully verify offline, so don't let a trivial spelling/case mismatch silently kill
 // the whole GAPP tyre calc.
 function gappLookupByName(dict, name) {
 if (!dict || !name) return undefined;
 if (dict[name] !== undefined) return dict[name];
 const norm = String(name).trim().toLowerCase();
 for (const key of Object.keys(dict)) {
 if (key.toLowerCase() === norm) return dict[key];
 }
 return undefined;
 }

 // GAPP fuel use per km for a driver/car (fuelLoadCalc: track base L/km + driver/car factor).
 // Shared by the race strategy, the testing plan and the race-log fuel calibration.
 // Wet / dry fuel per lap for a track = GAPP's wet / dry track fuel factors (both per km). Wet laps
 // burn LESS (Brands Hatch 0.75x, Melbourne 0.64x; the user's calculator shows the same) - the old
 // flat x1.12 "documented GAPP ratio" was unsourced and backwards. Without a track: the median over
 // every GAPP track that has both factors.
 function wetFuelRatio(trackName) {
 const g = trackName ? lookupGappTrack(trackName, 'trackData') : null;
 if (g && g.values[6] > 0 && g.values[7] > 0) return g.values[7] / g.values[6];
 if (wetFuelRatio.median == null) {
 const r = Object.values((D.gapp && D.gapp.trackData) || {}).filter((v) => v[6] > 0 && v[7] > 0).map((v) => v[7] / v[6]);
 wetFuelRatio.median = r.length ? medianOf(r) : 1;
 }
 return wetFuelRatio.median;
 }
 // Tyre left at the end of a stint: the user's buffers (dry 7%, wet 15%), else the old single 15%.
 function tyreWearLimit(isRain) {
 const tc = D.tyreConstants || {};
 const v = isRain ? tc.wearThresholdWet : tc.wearThresholdDry;
 return v != null ? v : (tc.wearThreshold != null ? tc.wearThreshold : 15);
 }
 function gappFuelPerKm(baseLkm, conc, aggr, exp, ti, engLvl, elecLvl) {
 const ff = D.gapp.fuelFactorCoeffs;
 return baseLkm + ff.concentration * conc + ff.aggressiveness * aggr + ff.experience * exp + ff.techInsight * ti + ff.engineLevel * engLvl + ff.electronicsLevel * elecLvl;
 }
 // GAPP stopCalc tyre life: km per 100% tread for one compound (p: trackWearLevel, temp, supFactor,
 // typeIdx, suspLvl, aggr, exp, weight, trackWearFactor, wetFactor, ctFactor). Shared by stopsFor
 // and the race-log tyre calibration so both use the identical formula.
 function gappTyreLifeKm(p) {
 const sc = D.gapp.stopCalc;
 return Math.pow(sc.trackWearLevelExp, p.trackWearLevel) * Math.pow(sc.tempExp, p.temp) * Math.pow(sc.supplierExp, p.supFactor) *
 Math.pow(sc.tyreTypeExp, p.typeIdx) * Math.pow(sc.suspensionExp, p.suspLvl) * Math.pow(sc.aggressivenessExp, p.aggr) *
 Math.pow(sc.experienceExp, p.exp) * Math.pow(sc.weightExp, p.weight) * (p.ctFactor || 1) *
 sc.baseWear * p.trackWearFactor * (p.wetFactor || 1);
 }

 // Whole-race temperature = average of the 8 low/high values over the 4 race-forecast segments
 // (missing values count as 25, as before). Used for the Race setup column and tyre wear - Heino's
 // tyre model also takes the race-average temp ('Setup & Strategy' Y2), not the start segment.
 function raceForecastAvgTemp(weather) {
 let sum = 0;
 for (let i = 1; i <= 4; i++) sum += ((parseFloat(weather[`raceQ${i}TempLow`]) || 25) + (parseFloat(weather[`raceQ${i}TempHigh`]) || 25)) / 2;
 return sum / 4;
 }

 function calcTyreStrategyGapp(track, testing, weather, car, driver, supplier, ctr, staffTd, domRaceWet) {
 const gapp = typeof GPRO_DATA !== 'undefined' ? GPRO_DATA.gapp : null;
 const trackName = track && track.trackName;
 const gappTrack = lookupGappTrack(trackName, 'trackData');
 if (!gapp) { logDebug('[GPRO][gapp tyre] no GPRO_DATA.gapp loaded'); return null; }
 if (!gappTrack) { logDebug(`[GPRO][gapp tyre] track "${trackName}" not found in gapp.trackData`); return null; }
 if (!driver) { logDebug('[GPRO][gapp tyre] no driver data'); return null; }
 if (!car) { logDebug('[GPRO][gapp tyre] no car data'); return null; }
 if (!supplier || !supplier.name) { logDebug('[GPRO][gapp tyre] no supplier data (supplier.name missing)'); return null; }
 const sc = gapp.stopCalc;
 const supFactor = gappLookupByName(sc.tyreSupplierFactor, supplier.name);
 const supCompoundFactor = gappLookupByName(gapp.tyreCompoundSupplierFactor, supplier.name);
 if (supFactor === undefined || supCompoundFactor === undefined) {
 logDebug(`[GPRO][gapp tyre] supplier name "${supplier.name}" doesn't match any known key (${Object.keys(sc.tyreSupplierFactor).join(', ')}) - using legacy`);
 return null;
 }

 const t = gappTrack.values;
 const trackDistanceTotal = t[8], trackFuelDry = t[6], trackFuelWet = t[7], trackWearFactor = t[9], trackCorners = t[11], trackLaps = t[12], lapLength = t[13];
 const laps = track ? (parseInt(track.laps) || trackLaps) : trackLaps;
 const pitInOut = track ? (parseFloat(track.timeInOutPits) || 20) : 20;
 const wearRatingStr = track ? (track.tyreWear || 'Medium') : 'Medium';
 const wearLevelLookup = gappLookupByName(sc.trackWearLevelMap, wearRatingStr);
 const trackWearLevel = wearLevelLookup !== undefined ? wearLevelLookup : 2;
 const rTemp = weather ? raceForecastAvgTemp(weather) : 25;

 const conc = numOrDefault(driver.concentration, 100);
 const aggr = numOrDefault(driver.aggressiveness, 50);
 const exp = numOrDefault(driver.experience, 50);
 const tiRaw = (driver.techInsight !== undefined && driver.techInsight !== null) ? driver.techInsight : driver.technicalInsight;
 const ti = numOrDefault(tiRaw, 50);
 const weight = numOrDefault(driver.weight, 75);
 const suspLvl = gappCarPartLvl(car, 'Suspension');
 const engLvl = gappCarPartLvl(car, 'Engine');
 const elecLvl = gappCarPartLvl(car, 'Electronics');
 const ctrValue = ctr || 0;

 // ctFactor: compound-specific constant ^ clear-track risk (Heino 'Setup & Strategy' BO31:BO35 / BS31:BS35;
 // GAPP's calcs.py received it but never applied it). Rain uses the WET clear-track risk in Heino,
 // which this tool doesn't read, so it's left at 1 for Rain.
 // Life is divided by the race-log tyre factor (observed / predicted wear per lap) once active.
 const tyreCal = tyreWearCalibration();
 // Usable km on one set (down to the wear limit) - the same number stopsFor divides the race by.
 function usableLifeKm(tyreTypeIdx, wetFactor, ctFactor) {
 const life = gappTyreLifeKm({ trackWearLevel, temp: rTemp, supFactor, typeIdx: tyreTypeIdx, suspLvl, aggr, exp, weight, trackWearFactor, wetFactor, ctFactor })
 / ((tyreTypeIdx !== sc.rainTyreTypeIndex && tyreCal.active) ? tyreCal.factor : 1);
 return life * ((100 - tyreWearLimit(tyreTypeIdx === sc.rainTyreTypeIndex)) / 100);
 }
 function stopsFor(tyreTypeIdx, wetFactor, ctFactor) {
 const stops = Math.ceil(trackDistanceTotal / usableLifeKm(tyreTypeIdx, wetFactor, ctFactor)) - 1;
 return Math.max(0, stops);
 }

 // Fuel L/km, scaled by the race-log fuel factor (observed / GAPP) once active. Every fuel use in
 // this strategy (dry, wet, per stint, FLD time cost) goes through it.
 const fuelCal = fuelRateCalibration();
 const fuelLkm = (base) => gappFuelPerKm(base, conc, aggr, exp, ti, engLvl, elecLvl) * (fuelCal.active ? fuelCal.factor : 1);

 let testingFuelPerLap = null;
 if (testing && testing.stintsDone && testing.stintsDone.length > 0) {
 const last = testing.stintsDone[testing.stintsDone.length - 1];
 const fs = parseInt(last.setFuel) || 0;
 const fl = parseInt(last.fuelLeft) || 0;
 const ld = parseInt((last.lapsDone || '0/0').split('/')[0]) || 1;
 if (fs > fl && ld > 0) testingFuelPerLap = (fs - fl) / ld;
 }
 const fuelPerLapDry = testingFuelPerLap || (trackDistanceTotal * fuelLkm(trackFuelDry) / laps);

 const compounds = [
 { name: 'Extra Soft', idx: 0, wetFactor: 1 },
 { name: 'Soft', idx: 1, wetFactor: 1 },
 { name: 'Medium', idx: 2, wetFactor: 1 },
 { name: 'Hard', idx: 3, wetFactor: 1 },
 { name: 'Rain', idx: sc.rainTyreTypeIndex, wetFactor: 0.73 },
 ];

  const results = [];
  const pt = gapp.pitTimeCalc;
  const analyze = analyzeWeather(weather, laps, estimateLapsPerWeatherPeriod(track));
  // Use DOM widget rain state when provided (overrides forecast-based commitRain)
  if (domRaceWet !== null && domRaceWet !== undefined && analyze) {
  analyze.commitRain = !!domRaceWet;
  // Race-start weather (DOM widget) decides the first phase, both ways (applyRaceStartWeather)
  applyRaceStartWeather(analyze, laps, domRaceWet);
  }
  const raceProfile = analyze ? analyze.raceProfile : null;
  const weatherStops = raceProfile ? raceProfile.transitions.length : 0;
  compounds.forEach(c => {
  const isRain = c.name === 'Rain';
  const ctFactor = isRain ? 1 : Math.pow(sc.wearFactors[c.idx], ctr || 0);
  let stops = stopsFor(c.idx, c.wetFactor, ctFactor);
  // Mixed conditions: dry compounds MUST pit at each weather transition to switch compound.
  // Rain compound is already wet — no weather stops needed.
  if (weatherStops > 0 && !isRain) stops = Math.max(stops, weatherStops);
  const stints = stops + 1;
  const lapsPerStint = Math.ceil(laps / stints);
  const trackFuelBase = isRain ? (trackFuelWet || trackFuelDry) : trackFuelDry;
  // Fuel per stint: for mixed races, compute phase-aware total fuel then split evenly across stints.
  let fuelPerStint;
  let mixedFuelInfo = null;
  if (raceProfile && raceProfile.type === 'mixed' && !isRain) {
  const fpLapDry = testingFuelPerLap || (trackDistanceTotal * fuelLkm(trackFuelDry) / laps);
  const fpLapWet = trackFuelWet ? (trackDistanceTotal * fuelLkm(trackFuelWet) / laps) : fpLapDry * wetFuelRatio(null);
  mixedFuelInfo = calcMixedRaceFuel(raceProfile, laps, fpLapDry, fpLapWet);
  fuelPerStint = Math.ceil(mixedFuelInfo.totalFuel / stints);
  } else {
  fuelPerStint = testingFuelPerLap
  ? Math.ceil(testingFuelPerLap * lapsPerStint)
  : Math.ceil(trackDistanceTotal * fuelLkm(trackFuelBase) / stints);
  }
  if (fuelPerStint > TANK_MAX || fuelPerStint <= 0) return; // infeasible for this stint count

  let tcd = 0;
  if (!isRain && c.idx > 0) {
  const oneStepTcd = laps * ((trackCorners * lapLength * gapp.compoundCalcConstant * (50 - rTemp)) + supCompoundFactor);
  tcd = oneStepTcd * c.idx; // Soft=1x, Medium=2x, Hard=3x the one-step time loss vs Extra Soft
  }
  const fld = gapp.fuelTimeCalcConstant * (trackDistanceTotal * trackDistanceTotal * fuelLkm(trackFuelBase) / stints);
  const hasTd = !!(staffTd && staffTd.hasTd);
  const infl = hasTd ? pt.withTd : pt.noTd;
  const staffConc = (staffTd && staffTd.staffConcentration) || 0;
  const staffStress = (staffTd && staffTd.staffStress) || 0;
  const tdExp = (staffTd && staffTd.tdExperience) || 0;
  const tdPitCoord = (staffTd && staffTd.tdPitCoordination) || 0;
  // Floor at 15s/stop - confirmed via our StrategyService (`max(15.0, $pitTime)`,
  // ) as a real sanity clamp GPRO's own pit stop can't go below. Our
  // GAPP-derived coefficients are a different calibration, but this floor is a fact about the
  // game itself, not something tied to either project's specific coefficients.
  const pitTimePerStop = Math.max(15, (fuelPerStint * infl.fuelInfluence) + pt.base + (infl.concInfluence * staffConc) +
  (hasTd ? (infl.stressInfluence * staffStress) + (infl.tdExpInfluence * tdExp) + (infl.tdPitCoordInfluence * tdPitCoord) : 0));
  const pits = stops * (pitTimePerStop + pitInOut);
  const total = tcd + fld + pits;

  results.push({
  name: c.name, stops, fuelPerStint, stints, lapsPerStint,
  // Laps one set lasts to the wear limit - the longest stint this compound allows.
  lifeLaps: Math.floor(usableLifeKm(c.idx, c.wetFactor, ctFactor) / (trackDistanceTotal / laps)),
  total: total.toFixed(1), tcd: tcd.toFixed(1), fld: fld.toFixed(1), pits: pits.toFixed(1),
  finalWear: tyreWearLimit(isRain).toFixed(1), isRain, mixedFuelInfo,
  });
  });
  if (results.length === 0) return null;

  // Total fuel: use mixed calculation when available, else standard dry estimate
  let totalFuel;
  if (raceProfile && raceProfile.type === 'mixed' && results.length) {
  const fpLapDry = testingFuelPerLap || (trackDistanceTotal * fuelLkm(trackFuelDry) / laps);
  const fpLapWet = trackFuelWet ? (trackDistanceTotal * fuelLkm(trackFuelWet) / laps) : fpLapDry * wetFuelRatio(null);
  totalFuel = calcMixedRaceFuel(raceProfile, laps, fpLapDry, fpLapWet).totalFuel;
  } else {
  totalFuel = Math.ceil(fuelPerLapDry * laps * 1.03);
  }
   return finalizeTyreStrategy(results, weather, rTemp, laps, pitInOut, fuelPerLapDry, totalFuel, null, ctrValue, supplier, parseInt(supplier.durability) || 4, parseInt(supplier.peakTemperature) || 25, 'gapp', domRaceWet, track);
 }

  // Real per-compound total-time data from GPRO Analyzer (internal formulas has none of this -
   // it's OUR OWN captured data in GPRO_DATA.gproAnalyzerCalibration, currently Spa GP + Kaunas GP
   // + Bremgarten GP + Zandvoort GP). This is actual observed race-strategy output for this exact
   // driver/car, not a formula estimate - so it outranks even GAPP when we have it for the current
   // track. (Each entry's `.setupReference`/`.pitStrategies` are stored reference-only, unread.)
 function lookupCalibratedTyreResults(trackName, ctr) {
 if (!trackName || typeof GPRO_DATA === 'undefined' || !GPRO_DATA.gproAnalyzerCalibration) return null;
 let calib = null;
 const firstWord = trackName.split(' ')[0];
 for (const [key, data] of Object.entries(GPRO_DATA.gproAnalyzerCalibration)) {
 if (trackName.includes(key.split(' ')[0]) || key.includes(firstWord)) { calib = data; break; }
 }
 if (!calib || !calib.strategies) return null;
 const ctrValue = ctr || 0;
 let scenarioKey = 'baseline';
 if (ctrValue >= 40 && calib.strategies.ctr50) scenarioKey = 'ctr50';
 else if (ctrValue >= 20 && calib.strategies.ctr30) scenarioKey = 'ctr30';
 else if (ctrValue >= 5 && calib.strategies.ctr10) scenarioKey = 'ctr10';
 const scenario = calib.strategies[scenarioKey] || calib.strategies.baseline;
 if (!scenario) return null;
 return {
 laps: calib.laps, pitLoss: calib.pitLoss,
 results: Object.entries(scenario).map(([name, s]) => ({
 name, stops: s.stops, fuelPerStint: s.fuel, stints: s.stops + 1,
 lapsPerStint: calib.laps ? Math.ceil(calib.laps / (s.stops + 1)) : 0,
 total: (s.total || 0).toFixed(1), tcd: (s.tcd || 0).toFixed(1),
 fld: (s.fld || 0).toFixed(1), pits: (s.pits || 0).toFixed(1),
 finalWear: '15.0', isRain: name === 'Rain',
 })),
 };
 }

 // Priority: (1) Per-track formula (real per-track data + verified formulae), (2) our calibrated model
 // calibrated data as fallback when GAPP has nothing for this track, (3) our own generic formula.
 // our calibrated model is NOT treated as ground truth - it's a single observation and can itself be
 // wrong (different car/driver/setup than yours). When both GAPP and calibrated data exist for a track,
 // both are computed and compared; if they diverge a lot per compound, `calibratedDivergence` is set and
 // both stop counts are surfaced in the UI instead of silently picking one.
 function calcTyreStrategySmart(track, testing, weather, car, driver, supplier, ctr, staffTd, domRaceWet) {
  const trackName = track && track.trackName;
  const legacyResult = calcTyreStrategy(track, testing, weather, car, driver, supplier, ctr, domRaceWet);
  const calibrated = lookupCalibratedTyreResults(trackName, ctr);
  const gappResult = calcTyreStrategyGapp(track, testing, weather, car, driver, supplier, ctr, staffTd, domRaceWet);
  let result = gappResult || (calibrated
  ? finalizeTyreStrategy(calibrated.results, weather, parseFloat(legacyResult.trackTemp), calibrated.laps || legacyResult.laps,
  calibrated.pitLoss || legacyResult.pitLoss, parseFloat(legacyResult.fuelPerLap), legacyResult.totalFuel, null, ctr || 0,
  supplier, supplier ? (parseInt(supplier.durability) || 4) : null, supplier ? (parseInt(supplier.peakTemperature) || 25) : null, 'calibrated', domRaceWet, track)
  : legacyResult);

 if (result !== legacyResult) {
 result.ownCrossCheck = {};
 legacyResult.results.forEach(r => { result.ownCrossCheck[r.name] = r.stops; });
 }

 // 3 of GPRO's 9 real tyre suppliers (Hancock, Bridgerock, Michelini - confirmed to exist per
 // docs/page-structures.md) have no disclosed numeric factor anywhere we've found, so
 // calcTyreStrategyGapp silently returns null for them and falls back to legacy/calibrated.
 // Surface that here instead of a console-only note, so the user knows why the per-track
 // formula wasn't used rather than assuming it just wasn't available at all.
 if (!gappResult && supplier && supplier.name) {
 const gapp = typeof GPRO_DATA !== 'undefined' ? GPRO_DATA.gapp : null;
 const known = gapp && gapp.stopCalc && gapp.stopCalc.tyreSupplierFactor;
 if (known && !Object.keys(known).some(k => k.toLowerCase() === String(supplier.name).trim().toLowerCase())) {
 result.supplierFactorUnknown = supplier.name;
 }
 }

 if (gappResult && calibrated) {
 result.calibratedCrossCheck = {};
 let divergent = [];
 calibrated.results.forEach(cr => {
 result.calibratedCrossCheck[cr.name] = cr.stops;
 const gr = gappResult.results.find(r => r.name === cr.name);
 if (gr && Math.abs(gr.stops - cr.stops) >= 1) {
 divergent.push(`${cr.name}: gapp=${gr.stops} vs our calibrated model=${cr.stops}`);
 }
 });
 if (divergent.length) result.calibratedDivergence = divergent;
 }
 return result;
 }


 // ============================================================
 // CAR SETUP CALCULATOR
 // ============================================================
 // Temperature coefficients derived by Tushant Sharma from Montreal calibration data
 // Each part has a base value at 0°C and a coefficient per °C
 const SETUP_PARTS = D.setupConstants?.parts || ['Front Wing', 'Rear Wing', 'Engine', 'Brakes', 'Gearbox', 'Suspension'];
 const SETUP_BASE_Q1 = D.setupConstants?.baseQ1 || { 'Front Wing': 227, 'Rear Wing': 567, 'Engine': 809, 'Brakes': 334, 'Gearbox': 686, 'Suspension': 493 };
 const SETUP_COEFF = D.setupConstants?.coeff || { 'Front Wing': 4.77, 'Rear Wing': 6.03, 'Engine': -3.13, 'Brakes': 6.0, 'Gearbox': -4.0, 'Suspension': -6.0 };
 const SETUP_Q2_DELTA = D.setupConstants?.q2Delta || { 'Front Wing': 0, 'Rear Wing': 0, 'Engine': 0, 'Brakes': 0, 'Gearbox': 0, 'Suspension': 0 };
 const SETUP_RACE_DELTA = D.setupConstants?.raceDelta || { 'Front Wing': 0, 'Rear Wing': 0, 'Engine': 0, 'Brakes': 0, 'Gearbox': 0, 'Suspension': 0 };
 const SETUP_WET_MOD = D.setupConstants?.wetMod || { 'Front Wing': 68, 'Rear Wing': -44, 'Engine': -5, 'Brakes': 5, 'Gearbox': -206, 'Suspension': 6 };
 const SETUP_TRACK_ADJ = D.setupConstants?.trackAdj || { 'Front Wing': 54.6, 'Rear Wing': 19.2, 'Engine': 6.5, 'Brakes': -16.0, 'Gearbox': -13.5, 'Suspension': 20.0 };
 const MONTREAL_POWER = D.setupConstants?.montrealPower ?? 12;

 function calcCarSetup(q1Temp, q2Temp, raceTemp, q1Wet, q2Wet, raceWet, trackPower) {
 const sessions = [
 { name: 'Q1', temp: q1Temp, delta: {}, isWet: q1Wet || false },
 { name: 'Q2', temp: q2Temp, delta: SETUP_Q2_DELTA, isWet: q2Wet || false },
 { name: 'Race', temp: raceTemp, delta: Object.fromEntries(SETUP_PARTS.map(p => [p, (SETUP_Q2_DELTA[p]||0) + (SETUP_RACE_DELTA[p]||0)])), isWet: raceWet || false },
 ];
 const powerDiff = (trackPower || MONTREAL_POWER) - MONTREAL_POWER;
 const results = {};
 for (const ses of sessions) {
 results[ses.name] = {};
 for (const part of SETUP_PARTS) {
 let base = SETUP_BASE_Q1[part] || 0;
 const coeff = SETUP_COEFF[part] || 0;
 const delta = ses.delta[part] || 0;
 base += (SETUP_TRACK_ADJ[part] || 0) * powerDiff;
 const wetMod = ses.isWet ? (SETUP_WET_MOD[part] || 0) : 0;
 results[ses.name][part] = Math.round(base + coeff * ses.temp + delta + wetMod);
 }
 }
 return results;
 }

 // ============================================================
 // GAPP-DERIVED SETUP FORMULA (driver-skill + car-level/wear aware)
 // Source: internal formulas calcs.py setupCalc, verified by reading source directly
 // (2026-07-17). Falls back to the legacy temperature-only calcCarSetup() above when the
 // track isn't in GPRO_DATA.gapp.trackData or when driver/car data isn't loaded yet.
 // ============================================================
 function gappCarPartLvl(car, partName) {
 if (!car) return 0;
 const idx = PART_NAMES.indexOf(partName);
 return idx >= 0 ? (parseInt(car[PART_LVL_KEYS[idx]]) || 0) : 0;
 }
 function gappCarPartWear(car, partName) {
 if (!car) return 0;
 const idx = PART_NAMES.indexOf(partName);
 return idx >= 0 ? (parseInt(car[PART_WEAR_KEYS[idx]]) || 0) : 0;
 }

 function calcCarSetupGappSession(trackName, sessionTemp, isWet, driver, car) {
 const gapp = typeof GPRO_DATA !== 'undefined' ? GPRO_DATA.gapp : null;
 const gappTrack = lookupGappTrack(trackName, 'trackData');
 if (!gapp) { logDebug('[GPRO][gapp setup] no GPRO_DATA.gapp loaded'); return null; }
 if (!gappTrack) { logDebug(`[GPRO][gapp setup] track "${trackName}" not found in gapp.trackData`); return null; }
 if (!driver) { logDebug('[GPRO][gapp setup] no driver data'); return null; }
 if (!car) { logDebug('[GPRO][gapp setup] no car data'); return null; }
 // Only reject if car is essentially empty (no part levels at all, e.g. the {lvlEngine,lvlSusp}
 // minimal fallback used before /UpdateCar has ever loaded). Missing individual parts already
 // default to 0 contribution via gappCarPartLvl, so don't require every field to be present.
 const anyLevelPresent = PART_LVL_KEYS.some(k => parseInt(car[k]) > 0);
 if (!anyLevelPresent) { logDebug('[GPRO][gapp setup] car object has no part levels at all - using legacy'); return null; }

 const t = gappTrack.values;
 const trackBaseWings = t[0] * 2, trackBaseEngine = t[1], trackBaseBrakes = t[2], trackBaseGears = t[3], trackBaseSusp = t[4], trackBaseWingSplit = t[5];
 const o = gapp.setupBaseOffsets, cl = gapp.setupCarLevelOffsets, cw = gapp.setupCarWearOffsets, dOff = gapp.setupDriverOffsets, ws = gapp.wingSplit;
 const T = Math.round(parseFloat(sessionTemp) || 25);

 // Real bug fixed 2026-08-13, found via a live screenshot comparison: `parseInt(x) || default`
 // treats a genuine 0 the same as missing data, silently substituting the fallback default. This
 // is common and expected for aggressiveness specifically (Rookie/Amateur guidance explicitly
 // wants it kept low, often near 0) - a driver with real aggressiveness=0 was getting the Engine
 // setup computed as if aggressiveness=50, a consistent +15 error confirmed against a real
 // gproanalyzer-style screenshot (0.3 driverOffset coefficient x 50 wrong vs x0 real = 15). Every
 // other value (wings/brakes/gearbox/suspension) matched the real screenshot exactly once this was
 // fixed, so the rest of the formula is correctly calibrated - this was purely a 0-vs-missing bug.
 const numOr = (v, def) => { const n = parseInt(v); return Number.isFinite(n) ? n : def; };
 const talent = numOr(driver.talent, 50);
 const aggr = numOr(driver.aggressiveness, 50);
 const exp = numOr(driver.experience, 50);
 const conc = numOr(driver.concentration, 100);
 const tiRaw = (driver.techInsight !== undefined && driver.techInsight !== null) ? driver.techInsight : driver.technicalInsight;
 const ti = numOr(tiRaw, 50);
 const weight = numOr(driver.weight, 75);
 const lvl = (name) => gappCarPartLvl(car, name);
 const wear = (name) => gappCarPartWear(car, name);
 const clamp = (v) => Math.max(0, Math.min(999, Math.round(v)));

 // Oval tracks (Indianapolis Oval, Rafaela Oval) scale down the driver-skill contribution to
 // setup - from our own SetupCalculatorService (disclosed public default 0.39,
 // applied to each part's driver-contribution term). Approximated here at whole-term granularity
 // (applied more selectively per sub-term in some models) since our formula combines each part's
 // driver contribution into a single expression - not independently verified against real oval
 // race data, but a coarse trackMult beats applying full-weight driver skill to a mechanic these
 // formulas weren't tuned for.
 const trackMult = (trackName === 'Indianapolis Oval' || trackName === 'Rafaela Oval') ? 0.39 : 1.0;

 // Wings (Front/Rear split around a shared base)
 let setupWeather = isWet ? ((o.wingWeatherWet * T) + o.wingWeatherOffset) * 2 : o.wingWeatherDry * T * 2;
 let setupDriver = talent * (trackBaseWings + setupWeather) * o.wingDriverMultiplier * trackMult;
 let setupCarLevel = cl[0][0] * lvl('Chassis') + cl[0][1] * lvl('Front Wing') + cl[0][1] * lvl('Rear Wing') + cl[0][2] * lvl('Underbody');
 let setupCarWear = cw[0][0] * wear('Chassis') + cw[0][1] * wear('Front Wing') + cw[0][1] * wear('Rear Wing') + cw[0][2] * wear('Underbody');
 const setupWings = (trackBaseWings + setupWeather + setupDriver + setupCarLevel + setupCarWear) / 2;
 let setupWingSplit = trackBaseWingSplit + (talent * ws.talentFactor) + (ws.levelFactor * (lvl('Front Wing') + lvl('Rear Wing')) / 2) + (setupWings * ws.setupWingsFactor) + (T * ws.tempFactor);
 if (isWet) setupWingSplit += ws.wetOffset;

 // Engine
 setupWeather = isWet ? (o.engineWeatherWet * T) + o.engineWeatherOffset : o.engineWeatherDry * T;
 setupDriver = ((dOff[0][0] * aggr) + (exp * (((trackBaseEngine + setupWeather) * o.engineDriverMultiplier) + o.engineDriverOffset))) * trackMult;
 setupCarLevel = cl[1][0] * lvl('Engine') + cl[1][1] * lvl('Cooling') + cl[1][2] * lvl('Electronics');
 setupCarWear = cw[1][0] * wear('Engine') + cw[1][1] * wear('Cooling') + cw[1][2] * wear('Electronics');
 const setupEng = trackBaseEngine + setupWeather + setupDriver + setupCarLevel + setupCarWear;

 // Brakes
 setupWeather = isWet ? (o.brakesWeatherWet * T) + o.brakesWeatherOffset : o.brakesWeatherDry * T;
 setupDriver = dOff[1][0] * talent * trackMult;
 setupCarLevel = cl[2][0] * lvl('Chassis') + cl[2][1] * lvl('Brakes') + cl[2][2] * lvl('Electronics');
 setupCarWear = cw[2][0] * wear('Chassis') + cw[2][1] * wear('Brakes') + cw[2][2] * wear('Electronics');
 const setupBra = trackBaseBrakes + setupWeather + setupDriver + setupCarLevel + setupCarWear;

 // Gears
 setupWeather = isWet ? (o.gearsWeatherWet * T) + o.gearsWeatherOffset : o.gearsWeatherDry * T;
 setupDriver = dOff[2][0] * conc * trackMult;
 setupCarLevel = cl[3][0] * lvl('Gearbox') + cl[3][1] * lvl('Electronics');
 setupCarWear = cw[3][0] * wear('Gearbox') + cw[3][1] * wear('Electronics');
 const setupGea = trackBaseGears + setupWeather + setupDriver + setupCarLevel + setupCarWear;

 // Suspension
 setupWeather = isWet ? (o.suspensionWeatherWet * T) + o.suspensionWeatherOffset : o.suspensionWeatherDry * T;
 setupDriver = (dOff[3][0] * exp * trackMult) + (dOff[3][1] * weight) + (isWet ? ti * 0.11 : 0);
 setupCarLevel = cl[4][0] * lvl('Chassis') + cl[4][1] * lvl('Underbody') + cl[4][2] * lvl('Sidepods') + cl[4][3] * lvl('Suspension');
 setupCarWear = cw[4][0] * wear('Chassis') + cw[4][1] * wear('Underbody') + cw[4][2] * wear('Sidepods') + cw[4][3] * wear('Suspension');
 const setupSus = trackBaseSusp + setupWeather + setupDriver + setupCarLevel + setupCarWear;

 return {
 'Front Wing': clamp(setupWings + setupWingSplit), 'Rear Wing': clamp(setupWings - setupWingSplit),
 'Engine': clamp(setupEng), 'Brakes': clamp(setupBra),
 'Gearbox': clamp(setupGea), 'Suspension': clamp(setupSus),
 };
 }

 // Tries the GAPP driver+car-aware formula per session; falls back to the legacy
 // temperature-only calcCarSetup() (same shape) when track/driver/car data isn't available.
 function calcCarSetupSmart(q1Temp, q2Temp, raceTemp, q1Wet, q2Wet, raceWet, trackPower, trackName, driver, car) {
 const q1 = calcCarSetupGappSession(trackName, q1Temp, q1Wet, driver, car);
 const q2 = calcCarSetupGappSession(trackName, q2Temp, q2Wet, driver, car);
 const race = calcCarSetupGappSession(trackName, raceTemp, raceWet, driver, car);
 if (q1 && q2 && race) return { Q1: q1, Q2: q2, Race: race, source: 'gapp' };
 const legacy = calcCarSetup(q1Temp, q2Temp, raceTemp, q1Wet, q2Wet, raceWet, trackPower);
 legacy.source = 'legacy';
  return legacy;
  }

  // ============================================================
  // ELITE-LEVEL SETUP HELPERS
  // ============================================================

  // Wing split optimization suggestion: the pilot is satisfied with FW+RW sum, but individual
  // values affect balance. Suggest testing ±shiftRange to find driver preference.
  function calcWingSplitSuggestion(driver, setup) {
  if (!driver || !setup) return null;
  const fw = setup['Front Wing'] || 0;
  const rw = setup['Rear Wing'] || 0;
  const talent = numOrDefault(driver.talent, 50);
  const shiftRange = D.gapp?.eliteWingSplit?.shiftRange || 50;
  // Higher talent drivers tend to prefer more rear wing (lower talent bias = more rear)
  const talentBias = D.gapp?.eliteWingSplit?.talentBias || -0.2465;
  const bias = Math.round(talent * talentBias);
  return {
  sum: fw + rw,
  currentFw: fw, currentRw: rw,
  suggestMoreRear: { fw: fw + bias, rw: rw - bias },
  suggestMoreFront: { fw: fw - bias, rw: rw + bias },
  note: `Test ±${shiftRange} shift from equal split. FW+RW sum = ${fw + rw} (pilot satisfied when sum is right). Talent ${talent} → bias ${bias > 0 ? '+' : ''}${bias} toward ${bias > 0 ? 'front' : 'rear'} wing.`,
  };
  }

  // ============================================================
  // MARGIN OF ACCEPTANCE (elite-verified formula)
  // ============================================================
  // MA = 135 - 0.3 × Technical Knowledge - 0.1 × Experience
  // Source: gpro-strategy.net, cross-validated with GPRO Calculator's own implementation.
  // Smaller MA = driver notices smaller setup errors = more precise setup needed = better driver.
  // Example: TechInsight=175, Experience=25 → MA = 135 - 52.5 - 2.5 = 80
  // Example: TechInsight=25, Experience=175 → MA = 135 - 7.5 - 17.5 = 110
  function calcMarginOfAcceptance(driver) {
  if (!driver) return null;
  const tkRaw = (driver.techInsight !== undefined && driver.techInsight !== null) ? driver.techInsight : driver.technicalInsight;
  const techKnowledge = numOrDefault(tkRaw, 50);
  const experience = numOrDefault(driver.experience, 50);
  return Math.round(135 - 0.3 * techKnowledge - 0.1 * experience);
  }

 // ============================================================
 // DRIVER STRATEGY (RaceSetup.asp risk block) - overtake/defend/start-approach/problem-pit-laps
 // ported from our own risk advisor (2026-07-19), a fully-disclosed
 // public heuristic (not a hidden-secrets formula, and per its own docstring "Heuristic advisor, not
 // a game formula" - same status as our own reasoning, just much better-considered). Adapted to our
 // driver-object field names and GAPP's 0-250 raw driver-stat scale. Dry/wet clear-track risk still
 // has no equivalent there (out of that advisor's scope by design - "driver energy... only affects
 // clear-track risk, which this advisor doesn't cover") so those two stay our own simpler heuristic,
 // reusing the CTR already configured in Settings for consistency with the tyre/fuel calcs.
 // ============================================================
 const RISK_OVERTAKE_BASE = { 'Very Easy': 20, 'Easy': 30, 'Normal': 40, 'Hard': 55, 'Very Hard': 65 };
 const RISK_DEFEND_BASE = { 'Very Easy': 50, 'Easy': 45, 'Normal': 40, 'Hard': 30, 'Very Hard': 25 };
 const RISK_GRIP_FACTOR = { 'Very Low': 0.82, 'Low': 0.91 };
 const RISK_TYRE_WEAR_FACTOR = { 'Very High': 0.93, 'High': 0.97 };
 const RISK_ATTR_SCALE = 2.5; // GPRO driver skills run 0-250; internal math uses 0-100
 const RISK_RAIN_WATCH = 30; // rain% from which a "dry" forecast still warrants caution
 const RISK_SHORT_RACE_KM = 293, RISK_LONG_RACE_KM = 310; // ~mean +/- 0.5 SD across GPRO's track pool
 const RISK_MIN = 5, RISK_MAX = 70;

 function calcDriverStrategyRecommendation(driver, ctr, track, raceWet, rainAvg, distanceKm) {
 const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
 const n = (key) => clamp((parseFloat(driver && driver[key]) || 125) / RISK_ATTR_SCALE, 0, 100);
 const overtaking = track && RISK_OVERTAKE_BASE[track.overtaking] !== undefined ? track.overtaking : 'Normal';
 const grip = (track && track.gripLevel) || '';
 const tyreWear = (track && track.tyreWear) || '';

 // Wet races shift weight to talent ("talent truly shines through" in tricky conditions);
 // dry races lean on concentration + experience.
 let composure = raceWet
 ? 0.30 * n('concentration') + 0.40 * n('talent') + 0.20 * n('experience') + 0.10 * n('motivation')
 : 0.40 * n('concentration') + 0.20 * n('talent') + 0.30 * n('experience') + 0.10 * n('motivation');
 // Aggression backed by experience buys attacking pace (overtake only); the share beyond it is
 // the mistake trap and trims overall margin.
 const aggGap = Math.max(0, n('aggressiveness') - n('experience'));
 const aggCovered = Math.min(n('aggressiveness'), n('experience'));
 composure = clamp(composure - 0.3 * aggGap, 0, 100);

 let mult = 0.55 + 0.80 * composure / 100;
 if (raceWet) mult *= 0.85;
 else if (rainAvg >= RISK_RAIN_WATCH) mult *= 0.92;
 mult *= RISK_GRIP_FACTOR[grip] || 1;
 mult *= RISK_TYRE_WEAR_FACTOR[tyreWear] || 1;
 const longRace = distanceKm >= RISK_LONG_RACE_KM;
 if (longRace) mult *= 0.90 + 0.10 * n('stamina') / 100;

 const snap = (v) => clamp(Math.round(v / 5) * 5, RISK_MIN, RISK_MAX);
 const overtakeRisk = snap(RISK_OVERTAKE_BASE[overtaking] * mult * (1 + 0.10 * aggCovered / 100));
 const defendRisk = snap(RISK_DEFEND_BASE[overtaking] * mult);

 // Start approach: composure + a bonus where hard passing makes grid position durable, trimmed if
 // a wet start meets low talent (0-3 matches GPRO's StartRisk select).
 let startScore = composure + 0.15 * aggCovered;
 startScore += overtaking === 'Hard' || overtaking === 'Very Hard' ? 10 : overtaking === 'Normal' ? 5 : 0;
 if (raceWet && n('talent') < 70) startScore -= 15;
 const startRisk = startScore >= 75 ? 3 : startScore >= 55 ? 2 : startScore >= 35 ? 1 : 0;
 const startRiskLabel = ['Avoid trouble', 'Maintain his position', 'Overtake where possible', 'Force his way to the front'][startRisk];

 const dryRisk = clamp(ctr || 0, 0, 100);
 const wetRisk = clamp(Math.round((ctr || 0) * 0.5), 0, 100);
 const malfunctionRisk = 10;

 // Break-even for "pit on a solvable problem" ("If Yes, enter pits only if more than N laps
 // remaining"): a repair stop costs pit-lane transit + ~15s repair; a limping car loses ~4.5s/lap
 // (official tutorial: 3-6s).
 const pitLoss = (track && parseFloat(track.timeInOutPits)) || 20;
 const problemPitLaps = clamp(Math.ceil((pitLoss + 15) / 4.5), 5, 12);

 return { overtakeRisk, defendRisk, dryRisk, wetRisk, malfunctionRisk, startRisk, startRiskLabel, problemPitLaps, overtaking, longRace };
 }

 // Plain-language "race engineer" summary of calcDriverStrategyRecommendation's dials.
 // Reimplemented (2026-07-19) directly against our actual current
 // RiskAdvisorService::phrase() source (previously this was built from the README's description
 // only, which turned out to undersell it - the real version has a per-rating-tier lead sentence
 // plus up to 2 caveats from a richer, ordered list, not just grip/long-race). Purely a template
 // over numbers already computed here - no LLM involved, degrades to a generic sentence if driver
 // data is thin.
 function mkRaceEngineerNarrative(rec, track, driver, raceWet) {
 if (!rec) return '';
 const trackName = (track && (track.name || track.trackName)) || 'this track';
 const overtaking = rec.overtaking;
 const grip = (track && track.gripLevel) || '';
 const tyreWear = (track && track.tyreWear) || '';
 const n = (key) => Math.max(0, Math.min(100, (parseFloat(driver && driver[key]) || 125) / RISK_ATTR_SCALE));

 let lead;
 if (overtaking === 'Very Easy') {
 lead = `Passing at ${trackName} comes cheap, so I'd keep overtake modest at ${rec.overtakeRisk} and put the effort into defending at ${rec.defendRisk}. And remember these dials only act in traffic - on a track this open, the lap time lives in your clear-track risk.`;
 } else if (overtaking === 'Easy') {
 lead = `Passing at ${trackName} comes cheap, so I'd keep overtake modest at ${rec.overtakeRisk} and put the effort into defending at ${rec.defendRisk} - your position is what's under threat here.`;
 } else if (overtaking === 'Hard' || overtaking === 'Very Hard') {
 lead = `Overtaking at ${trackName} is ${overtaking.toLowerCase()}, so I'd push overtake up to ${rec.overtakeRisk} to make moves stick - and since the track already makes you hard to pass, ${rec.defendRisk} on defence is plenty.`;
 } else {
 lead = `${trackName} is neutral for passing - a balanced ${rec.overtakeRisk} overtake / ${rec.defendRisk} defend split fits.`;
 }

 // Same priority order and 2-caveat cap as the source: wet/rain-watch, grip, aggression gap,
 // tyre wear, long-race stamina, falling back to a confidence read when nothing else applies.
 const caveats = [];
 if (raceWet) {
 const tal = n('talent');
 caveats.push(tal >= 70
 ? `It's a wet race and talent at ${Math.round(tal)} thrives in the spray, so I've only trimmed lightly.`
 : tal < 40
 ? `It's a wet race and with talent at ${Math.round(tal)} I'd stay well clear of trouble - both numbers are trimmed.`
 : `It's a wet race, so I've trimmed both - talent at ${Math.round(tal)} buys some margin, but not enough to push.`);
 }
 if (grip === 'Very Low' || grip === 'Low') {
 caveats.push(`Grip here is ${grip.toLowerCase()} - sliding cars punish ambition, so I've shaved both numbers.`);
 }
 const aggGap = Math.max(0, n('aggressiveness') - n('experience'));
 if (aggGap > 15) {
 caveats.push(`Watch the temper: aggressiveness ${Math.round(n('aggressiveness'))} against experience ${Math.round(n('experience'))} invites mistakes, so I held back a notch.`);
 }
 if (tyreWear === 'Very High') {
 caveats.push(`Tyre wear runs very high here - pushing chews the rubber you'll need at the end of each stint.`);
 }
 if (rec.longRace && n('stamina') < 60) {
 caveats.push(`It's a long race and stamina at ${Math.round(n('stamina'))} will fade late - another reason to stay tidy.`);
 }
 if (!caveats.length) {
 const conc = n('concentration'), exp = n('experience');
 caveats.push((conc + exp) / 2 >= 70
 ? `Concentration ${Math.round(conc)} and experience ${Math.round(exp)} give plenty of margin for these numbers.`
 : `The driver is the ceiling here - train concentration and experience before pushing these dials higher.`);
 }

 return `${lead} ${caveats.slice(0, 2).join(' ')}`;
 }

 // Pit-count tie-breaker note, driven by how hard passing is at this track. Suppressed when rain
 // is likely, since a wet race rewrites the whole plan anyway. Ported from our
 // RiskAdvisorService::strategyTip() () - a heuristic, not a game formula.
 function calcStrategyTip(overtaking, raceWet, rainAvg) {
 if (raceWet || rainAvg >= RISK_RAIN_WATCH) return null;
 if (overtaking === 'Hard' || overtaking === 'Very Hard') {
 return "Unsure between two strategies? Take the one with fewer pit stops - every stop drops you into traffic you can't easily clear when passing is this hard.";
 }
 if (overtaking === 'Very Easy' || overtaking === 'Easy') {
 return 'If two strategies are close on paper, the extra pit stop is affordable here - fresh tyres and clean air beat track position when passing is easy.';
 }
 return 'If two strategies are within a few seconds, prefer the one with fewer stops - track position still breaks ties.';
 }

 // Narrative on how race distance affects driver energy - only flagged for the short/long tails
 // (normal-length races say nothing). from our own RiskAdvisorService::distanceTip()
 // () - same RISK_SHORT_RACE_KM/RISK_LONG_RACE_KM bands already used elsewhere
 // in this file for calcDriverStrategyRecommendation's own long-race multiplier.
 function calcDistanceTip(distanceKm, stamina) {
 if (!distanceKm || distanceKm <= 0) return '';
 if (distanceKm < RISK_SHORT_RACE_KM) {
 return 'This is a short race, well under the usual length, so it spends less driver energy. You can carry higher clear-track risk for the extra pace and place your boost laps freely - there\'ll still be energy left to convert it.';
 }
 if (distanceKm > RISK_LONG_RACE_KM) {
 const staminaN = (parseFloat(stamina) || 125) / RISK_ATTR_SCALE;
 const staminaNote = staminaN < 60 ? " And with this driver's stamina, he'll fade late - lean conservative." : '';
  return `This is a long race, well over the usual length, so it drains more driver energy. Keep clear-track risk in check and budget your boost laps - a driver who runs flat crawls home.${staminaNote}`;
  }
  return '';
  }

  // === Q1/Q2 RISK DROPDOWN RECOMMENDATION ===
  // Qualify.asp/Qualify2.asp expose a single risk <select> per session (API fields setRisk /
  // q1Risk / q2Risk - confirmed in gpro-public-api.yml) with these 4 exact option texts.
  const QUAL_RISK_OPTIONS = ['Keep the car on the track', 'Push the car a little', 'Push the car a lot', 'Push the car to the limit'];
  const QUAL_RISK_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444'];
  // Our own heuristic (no sourced game formula maps race-risk dials onto this dropdown): blend
  // overtake+defend from calcDriverStrategyRecommendation into one qualifying aggression score.
  function qualRiskIdx(rec) {
  const q = Math.round(rec.overtakeRisk * 0.6 + rec.defendRisk * 0.4);
  return q <= 20 ? 0 : q <= 40 ? 1 : q <= 60 ? 2 : 3;
  }
  // Shared builder for initial render + live weather-dropdown update (kept in ONE place so the
  // two paths can't drift). `wet` should be THIS SESSION's wet state, not the whole-race forecast.
  function mkQualRiskInner(rec, sessionLabel, wet, currentVal) {
  const idx = qualRiskIdx(rec);
  const opt = QUAL_RISK_OPTIONS[idx];
  const clr = QUAL_RISK_COLORS[idx];
  let s = `<div style="padding:6px 8px;background:#1e293b;border-radius:4px;border-left:3px solid ${clr};">`;
  s += `<div style="color:${clr};font-weight:700;font-size:11px;">Set ${sessionLabel} Risk to: "${opt}"</div>`;
  if (currentVal) {
  const match = currentVal.trim() === opt;
  s += `<div style="color:#d1d5db;font-size:10px;margin-top:3px;">${match ? '✅' : '⚠️'} Current: "${currentVal.trim()}"${match ? '' : ' — recommended: "' + opt + '"'}</div>`;
  }
  s += `<div style="color:#9ca3af;font-size:9px;margin-top:3px;">Based on ${rec.overtaking} overtaking, driver composure,${wet ? ' wet conditions' : ' dry conditions'}${rec.longRace ? ', long race stamina' : ''}. Own heuristic - GPRO exposes no formula for this dropdown.</div>`;
  s += `</div>`;
  return s;
  }

 // "Time gain due to CTR" gadget (from our toolset, ).
 // seasonTrack.ctrGain/.ctrRace (GPRO Analyzer season data, see gpro-data.js) are gain-at-CTR=100
 // figures (confirmed ctrRace = ctrGain * laps for every track in the table); time gained at an
 // arbitrary CTR scales roughly linearly with it, per general understanding - own
 // simple scaling assumption, not a disclosed formula, flagged as such in the UI.
 function calcCtrTimeGain(seasonTrack, ctr) {
 if (!seasonTrack || seasonTrack.ctrGain == null) return null;
 const frac = Math.max(0, Math.min(100, ctr || 0)) / 100;
 return { perLap: +(seasonTrack.ctrGain * frac).toFixed(3), total: +(seasonTrack.ctrRace * frac).toFixed(1) };
 }

  // Boost-lap placement (3 sets of 3 laps): pays where pace converts into something - passing
  // chances in a pack, track position through the pit cycle (overcut via boosted in-laps), or gap
  // defence in the closing laps. Also from our own RiskAdvisorService.
 // noBoostThrough: no boost lap at or before this lap - the stint of a LOCKED start fuel (Q2 driven)
 // carries no fuel for boost, so a boost there only pulls the first pit forward (S113 R11 Las Vegas:
 // 41 L for 11 wet laps, advisor boosted L2 + L9).
 function calcBoostLapSuggestion(laps, stops, overtaking, raceWet, rainAvg, trackFuelRating, lapLengthKm, raceProfile, totalLaps, stopLapsHint, noBoostThrough) {
 if (laps < 12) return { laps: [], note: 'Too few laps to plan boost sets - place them by feel.' };
 const easyPassing = overtaking === 'Very Easy' || overtaking === 'Easy';
 const stintLen = Math.floor(laps / Math.max(1, stops + 1));
 const candidates = [];
 if (easyPassing) candidates.push(2);
 // v6.27.3: anchor boost sets to the REAL planned pit laps (2 laps before each stop) when the
 // fuel plan is known - the old even-split guess (i*stintLen-2) could land mid-stint, far from
 // any actual stop. Falls back to the even-split guess when no plan is passed.
 if (Array.isArray(stopLapsHint) && stopLapsHint.length) {
 stopLapsHint.forEach(sl => { const slInt = parseInt(sl) || 0; if (slInt >= 3 && slInt <= laps) candidates.push(Math.max(1, slInt - 2)); });
 } else {
 for (let i = 1; i <= stops; i++) candidates.push(i * stintLen - 2);
 }
 candidates.push(laps - 2);
  if (!easyPassing) candidates.push(2);
  candidates.push(Math.floor(laps / 2));

  const picked = [];
  if (noBoostThrough > 0) candidates.push(noBoostThrough + Math.round((laps - noBoostThrough) / 2));
  for (let lap of candidates) {
  lap = Math.max(1, Math.min(laps - 2, lap));
  if (noBoostThrough > 0 && lap <= noBoostThrough) continue;
  if (picked.some(taken => Math.abs(taken - lap) < 3)) continue;
  picked.push(lap);
  if (picked.length === 3) break;
  }
  picked.sort((a, b) => a - b);

  let note = easyPassing
  ? 'One set early while the field is still packed - passing is cheap here, so pace turns straight into positions - then boost into the pit windows.'
  : (stops > 0
  ? 'Boost the in-laps before the stops to jump the cars around you through the pit cycle; any spare set defends the final laps.'
  : 'No stops to play with, so spread the sets - one early, one mid-race, one to bring it home.');
  if (raceWet || rainAvg >= RISK_RAIN_WATCH) note += ' Rain could move the pit laps - treat these as dry-plan numbers.';
  // Real GPRO formula (confirmed via our disclosed BoostFuelService, reviewed
  // 2026-07-19): extra fuel = ROUNDUP(boost_laps * lap_length_km * a per-track dry/wet
  // coefficient). The exact per-track coefficient is not disclosed by any source we've checked
  // (not in GAPP's trackData, not in our public code). Estimate: boost burns ~12% extra
  // fuel per boosted lap, scaled by the track's fuel consumption rating (FUEL_BASE). This is a
  // rough approximation, not a verified formula - flagged as such below.
  // For mixed-condition races, boost laps in wet phases burn ~12% more fuel than dry.
  let extraFuel = 0;
  // v6.27.4: estimate whenever the lap length is known — tracks missing from TRACK_PROFILES
  // (e.g. Bremgarten) fell through to "can't estimate", which also meant the F&T fills silently
  // carried no boost fuel at all. Fall back to the FUEL_BASE['Medium'] rating and say so.
  if (lapLengthKm && lapLengthKm > 0) {
  const ratingKnown = !!trackFuelRating;
  const fuelBase = FUEL_BASE[trackFuelRating] || FUEL_BASE['Medium'];
  const ratingNote = ratingKnown ? '' : ' — no per-track fuel rating on file, assumed Medium';
  // Blend dry/wet boost fuel if raceProfile is available
  let estExtraFuel;
  if (raceProfile && raceProfile.type === 'mixed' && raceProfile.phases.length > 1 && totalLaps > 0) {
  // Count boost laps in each phase
  let dryBoostLaps = 0, wetBoostLaps = 0;
  raceProfile.phases.forEach(p => {
  const phaseBoostLaps = picked.filter(l => l >= p.startLap && l <= p.endLap).length;
  if (p.condition === 'dry') dryBoostLaps += phaseBoostLaps; else wetBoostLaps += phaseBoostLaps;
  });
  // Wet boost laps scale like wet laps (wetFuelRatio - wet laps burn less)
  estExtraFuel = Math.ceil((dryBoostLaps * lapLengthKm * fuelBase * 0.12) + (wetBoostLaps * lapLengthKm * fuelBase * 0.12 * wetFuelRatio(null)));
  const dryPct = dryBoostLaps > 0 ? ` (${dryBoostLaps} dry × 12%)` : '';
  const wetPct = wetBoostLaps > 0 ? ` (${wetBoostLaps} wet, burn x${wetFuelRatio(null).toFixed(2)} of dry)` : '';
  note += ` Estimated extra fuel for ${picked.length} boosted laps: ~${estExtraFuel}L${dryPct}${wetPct}. Mixed-condition estimate${ratingNote}.`;
  } else {
  estExtraFuel = Math.ceil(picked.length * lapLengthKm * fuelBase * 0.12);
  note += ` Estimated extra fuel for ${picked.length} boosted laps: ~${estExtraFuel}L (${(fuelBase * 0.12).toFixed(2)}L/km boost coefficient × ${lapLengthKm.toFixed(1)}km × ${picked.length} laps). Rough estimate - per-track coefficient not officially disclosed${ratingNote}.`;
  }
  extraFuel = estExtraFuel;
  } else {
  note += ' Boosts burn extra fuel per the real GPRO formula (laps x lap length x a per-track coefficient) - budget for it, but we don\'t have the track\'s lap length to estimate the amount here.';
  }

  // Race phase aggressiveness from Elite decision matrix
  const phaseData = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.overtakingDecision && GPRO_DATA.overtakingDecision.phaseMultipliers) ? GPRO_DATA.overtakingDecision.phaseMultipliers : null;
  let phaseGuidance = '';
  if (phaseData) {
  const earlyEnd = Math.round(laps * phaseData[0].maxPhase);
  const midEnd = Math.round(laps * phaseData[1].maxPhase);
  phaseGuidance = `Phase guidance: Laps 1-${earlyEnd} ${phaseData[0].label} (×${phaseData[0].multiplier}), laps ${earlyEnd+1}-${midEnd} ${phaseData[1].label} (×${phaseData[1].multiplier}), laps ${midEnd+1}-${laps} ${phaseData[2].label} (×${phaseData[2].multiplier}).`;
  note += ` ${phaseGuidance}`;
  }

  return { laps: picked, note, extraFuel };
  }

 // ============================================================
 // HAPPY RANGE
 // ============================================================
 // Driver's acceptable wear range based on Experience and Technical Insight
 // Higher Exp/TI = lower happy range = driver notices smaller wear changes
 function calcHappyRange(driver) {
 if (!driver) return null;
 const exp = numOrDefault(driver.experience, 50);
 const ti = numOrDefault(driver.techInsight, 50);
 const wings = Math.round(136.5 - 0.0952 * exp - 0.3067 * ti);
 const other = wings - 2;
 return {
 'Front Wing': wings, 'Rear Wing': wings,
 'Engine': other, 'Brakes': other, 'Gearbox': other, 'Suspension': other,
 };
 }

 // ============================================================
 // CAR PARTS WEAR PREDICTOR
 // ============================================================
 // Base race wear per part at CTR=0, Conc=100, Tal=50, Exp=50 (baseline driver)
 // Calibrated by Tushant Sharma from Montreal data across multiple driver configurations
 const PART_BASE_RACE_WEAR = D.partWearPrediction?.baseRaceWear || {
 'Chassis': 21, 'Engine': 37, 'Front Wing': 21, 'Rear Wing': 14,
 'Underbody': 20, 'Sidepods': 15, 'Cooling': 11, 'Gearbox': 29,
 'Brakes': 36, 'Suspension': 35, 'Electronics': 10,
 };
 const PART_CTR_WEAR = D.partWearPrediction?.ctrWear || {
 'Chassis': 0.10, 'Engine': 0.16, 'Front Wing': 0.10, 'Rear Wing': 0.06,
 'Underbody': 0.08, 'Sidepods': 0.08, 'Cooling': 0.04, 'Gearbox': 0.14,
 'Brakes': 0.46, 'Suspension': 0.12, 'Electronics': 0.06,
 };
 // Own-calibration whole-race wear for one part (fallback when the track has no GAPP wearData, and
 // the "(own)" cross-check column). Single shared model - fixed 2026-10-24: analyzeCar and the
 // multi-race projection used a second, separate "own" model (D.wearPerLap.base x laps) whose data
 // file values were WHOLE-RACE numbers (Chassis 21, Engine 37...) read as PER-LAP, so the "End (own)"
 // column showed 100% on every part (visible in a Bremgarten screenshot) and any no-wearData track
 // projected instant failure. Now all three call sites use this one Montreal-calibrated model.
 function ownPartRaceWear(name, driverFactor, ctr) {
 return Math.round(driverFactor * ((PART_BASE_RACE_WEAR[name] || 0) + (ctr || 0) * (PART_CTR_WEAR[name] || 0)));
 }

 // Driver wear factor: higher attributes = lower factor = less wear
 // Derived by Tushant Sharma from driver attribute analysis
 // Car Wear effects per attribute point (from zero baseline):
 // Concentration: ~0.025% per point
 // Talent: ~0.024% per point
 // Experience: ~0.021% per point
 // Driver factor on part wear: 0.998789138^Con x 0.998751839^Tal x 0.998707677^Exp (v6.28.1).
 // Source: BLACK STAR RACING Heino.xlsx 'Setup & Strategy' CO25:CR28 ("Dr Concentration/Talent/
 // Experience"); the same three constants appear in the user's MASTER.xlsx 'Season' row 2, which
 // labels the middle input TECH INS instead of Talent - unresolved (one driver logged so far, whose
 // Tal/TI can't separate them; Heino's labelling kept). Replaced an unsourced additive guess
 // (1 - 0.00025c - 0.00024t - 0.00021e) that gave 0.90 for Dave Cooper vs this 0.60: S113 Austin/
 // Bucharest observed wear ran 0.70/0.74x of the old prediction and 1.06/1.12x of this one.
 function calcDriverWearFactor(driver) {
 if (!driver) return 1.0;
 const conc = numOrDefault(driver.concentration, 100);
 const talent = numOrDefault(driver.talent, 50);
 const exp = numOrDefault(driver.experience, 50);
 return Math.pow(0.998789138, conc) * Math.pow(0.998751839, talent) * Math.pow(0.998707677, exp);
 }

 // Predicted whole-race wear % for one part (GAPP formula, PRIMARY wherever the track is known),
 // or null if track/data unavailable. Scaled by the race log's per-part observed/predicted median
 // once partWearCalibration() is active (S113 Austin/Bucharest ran 1.06/1.12x of this formula).
 function gappPartRaceWear(gappWear, levelFactors, partIdx, lvl, ctr, driverFactor) {
 if (!gappWear || !levelFactors) return null;
 const clampedLvl = Math.min(9, Math.max(1, lvl || 1));
 const levelExp = Math.pow(levelFactors[clampedLvl - 1], ctr);
 const cal = partWearCalibration();
 const calFactor = (cal.active && cal.factors[partIdx] != null) ? cal.factors[partIdx] : 1;
 return Math.round(gappWear.values[partIdx] * levelExp * driverFactor * calFactor);
 }

 // ============================================================
 // RACE LOG + SELF-CALIBRATION (v6.28.0)
 // ============================================================
 // Every visit to RaceAnalysis.asp parses GPRO's own post-race report (parseRaceAnalysisText) into
 // one compact record per season/race, stored in GM storage. Seeded records from races the user
 // sent as screenshots live in D.raceLogSeed; a captured record with the same season/race replaces
 // its seed. The log is the tool's growing memory of what REALLY happened with this car/driver:
 // - part wear: observed vs predicted per part. Once MIN_WEAR_CAL_RACES races agree, the median
 //   observed/predicted ratio per part scales the prediction (partWearCalibration). Two races so far
 //   (S113 R3 Austin 1.06x, R4 Bucharest 1.12x of the v6.28.1 driver factor) - not active until a third.
 // - fuel and tyres: measured per stint, shown as track memory on Race Setup. No automatic
 //   correction: GAPP's dry fuel rate matched reality at Austin, Bremgarten and Bucharest.
 // Copy/Import on the Race Log panel move the log between browsers (or back to this repo as a seed).
 const RACE_LOG_KEY = 'gpro_race_log';
 const MIN_WEAR_CAL_RACES = 3;

 function getRaceLog() {
 let stored = [];
 try { stored = JSON.parse(GM_getValue(RACE_LOG_KEY, '[]')) || []; } catch (e) { logError('race log unreadable', e); }
 const byKey = {};
 const seed = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.raceLogSeed) || [];
 seed.concat(stored).forEach((r) => { if (r && r.season && r.race) byKey[`${r.season}-${r.race}`] = r; });
 return Object.values(byKey).sort((a, b) => (a.season - b.season) || (a.race - b.race));
 }

 function saveRaceRecord(rec) {
 // Lap rows are folded into per-stint compound/wet-lap counts before storing (hundreds of history
 // races x ~70 rows would bloat GM storage); raceStints reads either form.
 if (rec.lapRows) {
 const st = raceStints(rec);
 rec = Object.assign({}, rec, { stintInfo: st.map((x) => ({ compound: x.compound, wetLaps: x.wetLaps })), rainEvidence: rainLapEvidence(rec) });
 const ploss = measuredPitLoss(rec);
 if (ploss != null) rec.pitLossMeasured = ploss;
 const cpl = carProblemLoss(rec);
 if (cpl != null) rec.carProblemLoss = cpl;
 const win = forecastWindowsFromLaps(rec);
 if (win) rec.forecast = Object.assign({}, rec.forecast || {}, { windows: win, source: 'race report' });
 delete rec.lapRows;
 }
 // The forecast + wait-to-pit settings Race Setup planned for this race (saved when it rendered),
 // so the rain policy can be checked against what really happened.
 const snap = getRaceForecasts()[`${rec.season}-${rec.race}`];
 if (snap) rec = Object.assign({}, rec, { forecast: rec.forecast ? Object.assign({}, snap, rec.forecast, { lapsWaitPitRain: snap.lapsWaitPitRain }) : snap });
 let stored = [];
 try { stored = JSON.parse(GM_getValue(RACE_LOG_KEY, '[]')) || []; } catch (e) { stored = []; }
 stored = stored.filter((r) => !(r.season === rec.season && r.race === rec.race));
 stored.push(rec);
 GM_setValue(RACE_LOG_KEY, JSON.stringify(stored));
 partWearCalibration.cache = null; fuelRateCalibration.cache = null; tyreWearCalibration.cache = null;
 }

 // Stints from a record: stint k runs [prevPit+1 .. pitLap] (GPRO labels a stop by the lap it pits
 // at the END of), the last one to the flag. Fuel in = start fuel / "refilled to"; fuel out = the
 // next pit's "fuel left" (a % - at most a couple of liters at a planned pit) or the exact finish
 // liters. Boost/wet counts come from the lap table when it was captured.
 function raceStints(rec) {
 const pits = (rec.pits || []).slice().sort((a, b) => a.lap - b.lap);
 const stints = [];
 for (let k = 0; k <= pits.length; k++) {
 const from = k === 0 ? 1 : pits[k - 1].lap + 1;
 const to = k < pits.length ? pits[k].lap : rec.laps;
 if (!(to >= from)) continue;
 const fuelIn = k === 0 ? rec.startFuel : pits[k - 1].refilledTo;
 const fuelOut = k < pits.length ? (pits[k].fuelLeftPct || 0) / 100 * TANK_MAX : rec.finishFuel;
 const tyreEnd = k < pits.length ? pits[k].tyreCond : rec.finishTyres;
 const inStint = (l) => l >= from && l <= to;
 const lapRows = (rec.lapRows || []).filter((r) => inStint(r.lap));
 const info = rec.stintInfo && rec.stintInfo[k];
 const compound = (rec.compounds && rec.compounds[k]) || (info && info.compound) || (lapRows.length ? lapRows[lapRows.length - 1].tyres : null);
 stints.push({
 from, to, laps: to - from + 1, compound, fuelIn, fuelOut, tyreEnd,
 fuelUsed: (fuelIn != null && fuelOut != null) ? fuelIn - fuelOut : null,
 boostLaps: rec.boostLaps ? rec.boostLaps.filter(inStint).length : null,
 wetLaps: lapRows.length ? lapRows.filter((r) => /rain/i.test(r.weather || '')).length : (info ? info.wetLaps : null),
 tyrePerLap: tyreEnd != null ? (100 - tyreEnd) / (to - from + 1) : null,
 });
 }
 return stints;
 }

 // Observed vs predicted race wear per part for one record. Prediction = GAPP's formula with the
 // record's own driver, levels and clear-track risk, unrounded and UNcalibrated (so the ratio
 // measures the raw model, not a model already corrected by earlier races).
 function racePartWearRatios(rec) {
 const gappWear = lookupGappTrack(rec.track, 'wearData');
 const levelFactors = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.gapp) ? GPRO_DATA.gapp.levelFactors : null;
 if (!gappWear || !levelFactors || !rec.partLevels || !rec.startWear || !rec.finishWear) return null;
 const d = rec.driver || {};
 const df = calcDriverWearFactor({ concentration: d.con, talent: d.tal, experience: d.exp });
 const ctr = (rec.risks && rec.risks.clearDry) || 0;
 return PART_NAMES.map((name, i) => {
 const lvl = Math.min(9, Math.max(1, rec.partLevels[i] || 1));
 const pred = gappWear.values[i] * Math.pow(levelFactors[lvl - 1], ctr) * df;
 const obs = rec.finishWear[i] - rec.startWear[i];
 // A part that hit 100% may have been capped (or broke) - its true wear is unknown.
 const usable = obs >= 0 && rec.finishWear[i] < 100 && pred > 0;
 return { name, lvl, obs, pred, ratio: usable ? obs / pred : null };
 });
 }

 // Per-part median observed/predicted over the log. `active` only once MIN_WEAR_CAL_RACES races
 // contribute - until then predictions stay pure GAPP (user decision 2026-10-24: collect first).
 function partWearCalibration() {
 if (partWearCalibration.cache) return partWearCalibration.cache;
 const perPart = PART_NAMES.map(() => []);
 let races = 0;
 getRaceLog().forEach((rec) => {
 // Dry races only: the prediction uses the dry clear-track risk, and wet laps wear differently.
 if (rec.wetLaps) return;
 const rows = racePartWearRatios(rec);
 if (!rows) return;
 races++;
 rows.forEach((r, i) => { if (r.ratio != null) perPart[i].push(r.ratio); });
 });
 // LEARNING RAMP (v6.46.0, user 2026-12-04: "learning after every race"): the correction starts
 // with the FIRST measured race instead of waiting for 3. Each part blends its median observed/
 // predicted ratio toward 1.0 by that part's own confidence (1/3 of the measured offset after one
 // race, 2/3 after two, the full honest median from three on) - so a single noisy race nudges
 // predictions a little rather than swinging them, and later races take over smoothly.
 const rawFactors = perPart.map(medianOf);
 const factors = rawFactors.map((raw, i) => (raw == null ? null : 1 + (raw - 1) * Math.min(1, perPart[i].length / MIN_WEAR_CAL_RACES)));
 const known = rawFactors.filter((v) => v != null);
 const avg = known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
 partWearCalibration.cache = { races, factors, rawFactors, active: factors.some((f) => f != null), avg };
 return partWearCalibration.cache;
 }

 const medianOf = (a) => { if (!a.length) return null; const x = a.slice().sort((p, q) => p - q); const m = Math.floor(x.length / 2); return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2; };
 // Fuel: per DRY stint, observed L used / GAPP prediction (the record's own driver + engine/
 // electronics levels). Boost laps are taken out with the same estimate the plans add for them
 // (0.12 x the Medium fuel base 2.4 L/km x lap km - S113 Bucharest/Mexico solved 0.86/1.33 L vs
 // 0.88/1.27 estimated). Mid-race stints end at the pit's "fuel left" % of the 180 L tank.
 function fuelRateCalibration() {
 if (fuelRateCalibration.cache) return fuelRateCalibration.cache;
 const ratios = [], racesUsed = new Set();
 getRaceLog().forEach((rec) => {
 const g = lookupGappTrack(rec.track, 'trackData');
 const d = rec.driver;
 if (!g || !d || !rec.partLevels || rec.boostLaps == null) return;
 const t = g.values;
 const perLap = t[8] * gappFuelPerKm(t[6], d.con, d.agr, d.exp, d.tei, rec.partLevels[1] || 1, rec.partLevels[10] || 1) / (t[12] || 1);
 const boostPerLap = 0.12 * 2.4 * t[13];
 raceStints(rec).forEach((st) => {
 if (st.fuelUsed == null || st.wetLaps || st.laps < 5 || st.boostLaps == null) return;
 ratios.push((st.fuelUsed - st.boostLaps * boostPerLap) / (st.laps * perLap));
 racesUsed.add(`${rec.season}-${rec.race}`);
 });
 });
 const raw = medianOf(ratios);
 const trust = Math.min(1, racesUsed.size / MIN_WEAR_CAL_RACES);
 const factor = raw != null ? 1 + (raw - 1) * trust : null;
 fuelRateCalibration.cache = { races: racesUsed.size, stints: ratios.length, factor, raw, trust, active: factor != null };
 return fuelRateCalibration.cache; }
 // Tyres: per DRY non-Rain stint, observed tread used per lap / GAPP's (lap km / life km). The
 // record's own track wear rating, race temperature, driver, suspension level and clear-track risk
 // feed the shared life formula; Rookie/Amateur always run Pipirelli (rules 2.5).
 function tyreWearCalibration() {
 if (tyreWearCalibration.cache) return tyreWearCalibration.cache;
 const ratios = [], racesUsed = new Set();
 const sc = D.gapp.stopCalc;
 getRaceLog().forEach((rec) => {
 const g = lookupGappTrack(rec.track, 'trackData');
 const d = rec.driver;
 const pub = D.trackPub && (D.trackPub[rec.track] || D.trackPub[(g || {}).key]);
 const temp = rec.temp ? (rec.temp.avg != null ? rec.temp.avg : (rec.temp.min + rec.temp.max) / 2) : null;
 const supplier = rec.supplier || ((rec.league === 'Rookie' || rec.league === 'Amateur') ? 'Pipirelli' : null);
 const supFactor = supplier ? gappLookupByName(sc.tyreSupplierFactor, supplier) : undefined;
 if (!g || !d || !pub || temp == null || supFactor === undefined || !rec.partLevels) return;
 const lvl = gappLookupByName(sc.trackWearLevelMap, pub.tyreWear || 'Medium');
 raceStints(rec).forEach((st) => {
 const idx = { 'Extra Soft': 0, 'Soft': 1, 'Medium': 2, 'Hard': 3 }[st.compound];
 if (idx == null || st.tyrePerLap == null || st.wetLaps || st.laps < 5) return;
 const life = gappTyreLifeKm({ trackWearLevel: lvl !== undefined ? lvl : 2, temp, supFactor, typeIdx: idx, suspLvl: rec.partLevels[9] || 1, aggr: d.agr, exp: d.exp, weight: d.wei, trackWearFactor: g.values[9], ctFactor: Math.pow(sc.wearFactors[idx], (rec.risks && rec.risks.clearDry) || 0) });
 ratios.push(st.tyrePerLap / (g.values[13] / life * 100));
 racesUsed.add(`${rec.season}-${rec.race}`);
 });
 });
 const raw = medianOf(ratios);
 const trust = Math.min(1, racesUsed.size / MIN_WEAR_CAL_RACES);
 const factor = raw != null ? 1 + (raw - 1) * trust : null;
 tyreWearCalibration.cache = { races: racesUsed.size, stints: ratios.length, factor, raw, trust, active: factor != null };
 return tyreWearCalibration.cache;
 }

 // Parses RaceAnalysis.asp from its visible TEXT (document.body.innerText), not DOM selectors: the
 // page's markup was never inspected, but its printed labels are known from screenshots (S113 R4).
 // Text survives cosmetic markup changes, and the same parser would accept a pasted copy of the
 // page. Returns null unless the heading, parts levels and both wear rows were all found.
 function parseRaceAnalysisText(text) {
 if (!text) return null;
 const t = text.replace(/\r/g, '');
 const head = t.match(/Race analysis:\s*([^\n]+?)\s*\(([^)\n]+)\)\s*-\s*Season\s*(\d+)\s*-\s*Race\s*(\d+)\s*\(\s*([A-Za-z]+)/i);
 if (!head) return null;
 const ints = (s, n) => (s.match(/-?\d+/g) || []).slice(0, n).map(Number);
 const pcts = (s, n) => (s.match(/(\d+)\s*%/g) || []).slice(0, n).map((x) => parseInt(x));
 const parts = t.match(/Car parts level([\s\S]*?)Car parts wear \(at the start\)([\s\S]*?)Car parts wear \(at the finish\)([\s\S]*)/i);
 if (!parts) return null;
 const partLevels = ints(parts[1], 11), startWear = pcts(parts[2], 11), finishWear = pcts(parts[3], 11);
 if (partLevels.length !== 11 || startWear.length !== 11 || finishWear.length !== 11) return null;
 const num = (re) => { const m = t.match(re); return m ? parseInt(m[1]) : null; };
 const rec = {
 season: parseInt(head[3]), race: parseInt(head[4]), track: head[1].trim(), league: head[5],
 partLevels, startWear, finishWear,
 startFuel: num(/Start fuel:\s*(\d+)/i),
 finishTyres: num(/Tyres condition after finish:\s*(\d+)\s*%/i),
 finishFuel: num(/Fuel left in the car after finish:\s*(\d+)/i),
 source: 'RaceAnalysis.asp', capturedAt: new Date().toISOString().slice(0, 10),
 };
 const pos = t.match(/Positions\s*Start\s*Finish\s*(\d+)\s+(\d+)/i);
 if (pos) { rec.startPos = parseInt(pos[1]); rec.finishPos = parseInt(pos[2]); }
 const risks = t.match(/Malfunct\w*\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)/i);
 if (risks) rec.risks = { overtake: +risks[1], defend: +risks[2], clearDry: +risks[3], clearWet: +risks[4], malf: +risks[5] };
 const drv = t.match(/Driver attributes[\s\S]*?\bWei\b([\s\S]*?)Driver energy/i);
 if (drv) {
 const v = ints(drv[1].replace(/\([^)]*\)/g, ' '), 11);
 if (v.length === 11) rec.driver = { oa: v[0], con: v[1], tal: v[2], agr: v[3], exp: v[4], tei: v[5], sta: v[6], cha: v[7], mot: v[8], rep: v[9], wei: v[10] };
 // v6.47.2: the driver's name heads the attributes row ("Dave Cooper 89 174 ...") - stored so
 // results can be grouped per driver for score calibration (driverOutcomeLedger).
 const nm = drv[1].match(/([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){1,2})\s+\d+\s+\d+/);
 if (nm) rec.driverName = nm[1].trim();
 }
 const setup = t.match(/\bRace\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(Extra Soft|Soft|Medium|Hard|Rain)/i);
 if (setup) rec.raceSetup = { fw: +setup[1], rw: +setup[2], eng: +setup[3], bra: +setup[4], gear: +setup[5], susp: +setup[6], tyres: setup[7] };
 // Setup tracking: both qualifying setups + lap times/positions next to the race setup.
 ['Q1', 'Q2'].forEach((q) => {
 const m = t.match(new RegExp('\\b' + q + '\\s+(\\d+)\\s+(\\d+)\\s+(\\d+)\\s+(\\d+)\\s+(\\d+)\\s+(\\d+)\\s+(Extra Soft|Soft|Medium|Hard|Rain)', 'i'));
 if (m) rec[q.toLowerCase() + 'Setup'] = { fw: +m[1], rw: +m[2], eng: +m[3], bra: +m[4], gear: +m[5], susp: +m[6], tyres: m[7] };
 });
 const qt = t.match(/Qualification 1\s+Qualification 2\s+([\d:.]+)s\s*\(#(\d+)\)\s+([\d:.]+)s\s*\(#(\d+)\)/i);
 if (qt) rec.qualifying = { q1Time: qt[1], q1Pos: +qt[2], q2Time: qt[3], q2Pos: +qt[4] };
 // Finances block ("Financial analysis of the last race"): net race total + balance after it,
 // e.g. S113 R4 "Total: $8.445.820" / "Current balance: $58.202.124" (dot-thousands, costs "$-520.000").
 const fin = t.match(/Financial analysis[\s\S]*?\bTotal:?\s*(\$\s*-?[\d.]+)/i);
 if (fin) rec.netIncome = (/-/.test(fin[1]) ? -1 : 1) * parseGproCash(fin[1]);
 const bal = t.match(/Current balance:?\s*(\$\s*-?[\d.]+)/i);
 if (bal) rec.balanceAfter = (/-/.test(bal[1]) ? -1 : 1) * parseGproCash(bal[1]);
 const sup = t.match(/Tyre supplier\s+([A-Z][A-Za-z]+)/);
 if (sup) rec.supplier = sup[1];
 const pha = t.match(/Power\s+Handling\s+Acceleration\s+(\d+)\s+(\d+)\s+(\d+)/i);
 if (pha) rec.carPHA = { p: +pha[1], h: +pha[2], a: +pha[3] };
 rec.pits = [];
 const pitRe = /Stop\s*(\d+)\s*\(\s*Lap\s*(\d+)\s*\)\s*([\s\S]*?)\s*(\d+)\s*%\s*(\d+)\s*%\s*(\d+)\s*liters?\s*([\d.]+)\s*s/gi;
 let m;
 while ((m = pitRe.exec(t))) rec.pits.push({ lap: +m[2], reason: m[3].replace(/\s+/g, ' ').trim(), tyreCond: +m[4], fuelLeftPct: +m[5], refilledTo: +m[6], pitTime: parseFloat(m[7]) });
 // Lap table rows: "12 [B] 1:23.269 3 Medium Cloudy 33° 60% -". B marks a boost lap.
 rec.lapRows = [];
 const lapRe = /^\s*(\d{1,3})\s*(B)?\s+(\d+:\d{2}\.\d{3}|-)\s+(\d{1,2})\s+(Extra Soft|Soft|Medium|Hard|Rain)\s+([A-Za-z][A-Za-z ]*?)\s+(-?\d+)\s*°\s+(\d+)\s*%[ \t]*([^\n]*)/gim;
 while ((m = lapRe.exec(t))) rec.lapRows.push({ lap: +m[1], boost: !!m[2], time: lapSeconds(m[3]), pos: +m[4], tyres: m[5], weather: m[6].trim(), temp: +m[7], hum: +m[8], event: (m[9] || '').trim() });
 rec.driverMistakes = rec.lapRows.filter((r) => /mistake/i.test(r.event)).map((r) => r.lap);
 // Overtaking table: "Overtaking attempts initiated: <blocked> <successful>" / "...made upon you: ..."
 const ot = t.match(/Overtaking attempts initiated:?\s*(\d+)\s+(\d+)[\s\S]*?made upon you:?\s*(\d+)\s+(\d+)/i);
 if (ot) rec.overtakes = { attempts: +ot[1] + +ot[2], blocked: +ot[1], success: +ot[2], onYou: +ot[3] + +ot[4], onYouBlocked: +ot[3], onYouSuccess: +ot[4] };
 const raced = rec.lapRows.filter((r) => r.lap > 0);
 rec.laps = raced.length ? Math.max(...raced.map((r) => r.lap)) : null;
 rec.boostLaps = raced.length ? raced.filter((r) => r.boost).map((r) => r.lap) : null;
 if (raced.length) {
 const temps = raced.map((r) => r.temp);
 rec.temp = { min: Math.min(...temps), max: Math.max(...temps), avg: Math.round(temps.reduce((a, b) => a + b, 0) / temps.length * 10) / 10 };
 rec.wetLaps = raced.filter((r) => /rain/i.test(r.weather)).length;
 }
 // The report repeats the race forecast (live S113 R1-R6, 2026-11-08: "Rain probability: 0% - 5%"
 // or a single "0%"), so forecast-vs-reality is known for every logged race.
 // "Technical problems / Lap 57  The cooling of the car stopped functioning" (S113 R8 Brands Hatch).
 const tpAt = t.search(/Technical problems/i);
 if (tpAt >= 0) {
 const tpEnd = t.slice(tpAt).search(/Tyres condition after finish/i);
 const sec = t.slice(tpAt, tpEnd > 0 ? tpAt + tpEnd : tpAt + 800);
 const tpRe = /Lap\s*(\d+)\s+([^\n\t]+)/gi;
 rec.techProblems = [];
 while ((m = tpRe.exec(sec))) rec.techProblems.push({ lap: +m[1], text: m[2].trim(), part: partFromProblemText(m[2]) });
 }
 const fcRe = /Rain probability:?\s*(\d+)\s*%(?:\s*-\s*(\d+)\s*%)?/gi;
 const fc = [];
 while ((m = fcRe.exec(t))) fc.push({ rainMin: +m[1], rainMax: m[2] != null ? +m[2] : +m[1] });
 if (fc.length === 4) rec.forecastWindows = fc;
 return rec;
 }

 // One-line memory of earlier races at this track (shown on Race Setup). null when none logged.
 // ---- rain policy: stay out on dry tyres vs pit for Rain (user, 2026-11-08) ----
 // GPRO's RaceSetup has "wait to pit if it starts/stops raining" (LapsWaitPitRain/Dry, 0-80, GPRO
 // default 3). Other managers set the rain wait high (60+ laps) so the driver doesn't pit for a
 // passing shower. Our plan treats every window that is not more likely wet than dry (midpoint
 // <= 50%) as dry, so for such a race the driver stays out (wait = the race length, the field's own
 // maximum) - otherwise GPRO's
 // default makes him pit for Rain after 3 wet laps, which the plan never asked for. Every race then
 // logs what happened (rainEvidence + the forecast snapshot) and rainPolicyEvidence() re-checks it.
 const RACE_FORECASTS_KEY = 'gpro_race_forecasts';
 // The wait field's range is 0..race laps (RaceSetup.asp label "(0 - 75)" at 75-lap Brands Hatch).
 // Upper bound GPRO prints beside a numeric box, e.g. "Wait to pit if it starts raining: (0 - 75)".
 function fieldRangeMax(name, root) {
 const el = (root || document).querySelector(`[name="${name}"]`);
 const row = el && (el.closest('tr') || el.parentElement);
 const m = row ? /\(\s*\d+\s*-\s*(\d+)\s*\)/.exec(row.textContent) : null;
 return m ? +m[1] : null;
 }
 function lapSeconds(txt) {
 const m = /^(\d+):(\d{2}\.\d{3})$/.exec(String(txt || '').trim());
 return m ? +m[1] * 60 + parseFloat(m[2]) : null;
 }
 function getRaceForecasts() {
 try { return JSON.parse(GM_getValue(RACE_FORECASTS_KEY, '{}')) || {}; } catch (e) { return {}; }
 }
 // The plan as it will be raced (GPRO's saved values once confirmed, else the advisor's plan), merged
 // into the race's forecast snapshot so the race report can grade it (raceReview).
 function saveRacePlanSnapshot(key, plan) {
 const all = getRaceForecasts();
 all[key] = Object.assign({}, all[key] || {}, { plan });
 GM_setValue(RACE_FORECASTS_KEY, JSON.stringify(all));
 }
 function saveRaceForecast(key, snap) {
 const all = getRaceForecasts();
 all[key] = Object.assign({}, snap, all[key] && all[key].plan ? { plan: all[key].plan } : {});
 const keys = Object.keys(all);
 if (keys.length > 60) keys.slice(0, keys.length - 60).forEach((k) => delete all[k]);
 GM_setValue(RACE_FORECASTS_KEY, JSON.stringify(all));
 }
 // Average lap time by condition/tyre from one race's lap table. Laps that aren't clean racing laps
 // are dropped: lap 1, pit laps and the out-lap after them, boost laps, laps with an event.
 function rainLapEvidence(rec) {
 const pitLaps = new Set();
 (rec.pits || []).forEach((p) => { pitLaps.add(p.lap); pitLaps.add(p.lap + 1); });
 const clean = (rec.lapRows || []).filter((r) => r.lap > 1 && r.time && !r.boost && !pitLaps.has(r.lap) && !(r.event && r.event !== '-'));
 const wet = (r) => /rain/i.test(r.weather || '');
 const avg = (rows) => rows.length ? Math.round(rows.reduce((a, r) => a + r.time, 0) / rows.length * 1000) / 1000 : null;
 const dryOnDry = clean.filter((r) => !wet(r) && r.tyres !== 'Rain');
 const wetOnDry = clean.filter((r) => wet(r) && r.tyres !== 'Rain');
 const wetOnRain = clean.filter((r) => wet(r) && r.tyres === 'Rain');
 const allWet = (rec.lapRows || []).filter((r) => r.lap > 0 && wet(r));
 const raced = (rec.lapRows || []).filter((r) => r.lap > 0).sort((a, b) => a.lap - b.lap);
 const startWet = raced.length ? wet(raced[0]) : false;
 const firstDry = startWet ? raced.find((r) => !wet(r)) : null;
 return { dryAvg: avg(dryOnDry), nDry: dryOnDry.length, wetOnDryAvg: avg(wetOnDry), nWetOnDry: wetOnDry.length,
 wetOnRainAvg: avg(wetOnRain), nWetOnRain: wetOnRain.length, wetLapList: allWet.map((r) => r.lap),
 startWet, rainStopLap: firstDry ? firstDry.lap : null, startTyres: raced.length ? raced[0].tyres : null };
 }
 // Forecast window k = race minutes [30k, 30k+30) (window 4 runs to the flag). Laps are placed by
 // this manager's own cumulative lap time - an approximation: the wiki ties weather periods to
 // Elite pace, so for a slower car a window ends a lap or two earlier than mapped here.
 function forecastWindowsFromLaps(rec) {
 const fw = rec.forecastWindows;
 const rows = (rec.lapRows || []).filter((r) => r.lap > 0).sort((a, b) => a.lap - b.lap);
 if (!fw || fw.length !== 4 || !rows.length || rows.some((r) => !r.time)) return null;
 const out = fw.map((w) => Object.assign({}, w, { startLap: null, endLap: null, wetLaps: 0 }));
 let elapsed = 0;
 rows.forEach((r) => {
 const k = Math.min(3, Math.floor(elapsed / 1800));
 const w = out[k];
 if (w.startLap == null) w.startLap = r.lap;
 w.endLap = r.lap;
 if (/rain/i.test(r.weather || '')) w.wetLaps++;
 elapsed += r.time;
 });
 return out;
 }
 // Same "most likely" rule as analyzeWeather, for logged windows ({rainMin, rainMax}): rain is
 // the likely outcome only when the midpoint of the printed range is over 50%.
 function windowLikelyRain(w) {
 if (!w || w.rainMax == null) return false;
 const lo = w.rainMin != null ? w.rainMin : w.rainMax;
 return (lo + w.rainMax) / 2 > 50;
 }
 const FORECAST_BANDS = [[0, 9], [10, 19], [20, 29], [30, 39], [40, 59], [60, 100]];
 // Every logged window (that the race reached), grouped by its forecast's upper rain %: how many
 // had any rain lap. This is what the "more likely wet" rule and the stay-out rule are checked against.
 function forecastBandEvidence() {
 const bands = FORECAST_BANDS.map(([lo, hi]) => ({ lo, hi, windows: 0, rained: 0 }));
 let races = 0;
 getRaceLog().forEach((r) => {
 const ws = r.forecast && r.forecast.windows;
 if (!ws || !ws.some((w) => w.startLap != null)) return;
 races++;
 ws.forEach((w, k) => {
 if (w.startLap == null || w.rainMax == null) return;
 if (k === 0 && r.rainEvidence && r.rainEvidence.startWet) return;
 const b = bands.find((x) => w.rainMax >= x.lo && w.rainMax <= x.hi);
 if (!b) return;
 b.windows++;
 if (w.wetLaps > 0) b.rained++;
 });
 });
 return { races, bands: bands.filter((b) => b.windows) };
 }
 function forecastEvidenceLine() {
 const ev = forecastBandEvidence();
 if (!ev.races) return '';
 return `<div style="font-size:9px;color:#9ca3af;margin-top:4px;">📒 Forecast vs reality (${ev.races} race${ev.races !== 1 ? 's' : ''} logged): ` +
 ev.bands.map((b) => `${b.lo}-${b.hi}% rained in ${b.rained} of ${b.windows} window${b.windows !== 1 ? 's' : ''}`).join(' · ') +
 `. The plan calls a window wet only when rain is more likely than not (midpoint of the printed range > 50%).</div>`;
 }
 // What the log says so far: seconds per lap lost on dry tyres in the wet and on Rain tyres in the
 // wet (each vs that race's own dry laps), and how often forecast windows the plan called dry
 // (rain not more likely than not) really rained.
 function rainPolicyEvidence() {
 const log = getRaceLog();
 const dryPen = [], rainPen = [];
 let dryWindows = 0, dryRained = 0;
 log.forEach((r) => {
 const ev = r.rainEvidence;
 if (ev && ev.dryAvg) {
 if (ev.nWetOnDry >= 2) dryPen.push(ev.wetOnDryAvg - ev.dryAvg);
 if (ev.nWetOnRain >= 2) rainPen.push(ev.wetOnRainAvg - ev.dryAvg);
 }
 const f = r.forecast;
 if (f && f.windows) {
 f.windows.forEach((w) => {
 if (!(w.rainMax > 0) || windowLikelyRain(w) || w.startLap == null || !(w.endLap >= w.startLap)) return;
 dryWindows++;
 const wet = w.wetLaps != null ? w.wetLaps > 0 : !!(ev && ev.wetLapList && ev.wetLapList.some((l) => l >= w.startLap && l <= w.endLap));
 if (wet) dryRained++;
 });
 }
 });
 return { dryTyrePenalty: dryPen.length ? medianOf(dryPen) : null, nDry: dryPen.length,
 rainTyrePenalty: rainPen.length ? medianOf(rainPen) : null, nRain: rainPen.length, dryWindows, dryRained };
 }
 // Wait-to-pit plan for this race. Only the "starts raining" wait is set, and only when the plan
 // runs the race dry although some window carries a rain chance. Once the log has measured both
 // penalties, staying out must also beat pitting twice (to Rain and back) over one whole forecast
 // window of rain; when it doesn't, GPRO's default wait is left alone.
 function rainWaitPlan(analyze, totalLaps, lapsPerPeriod, pitLoss) {
 if (!analyze || !analyze.raceProfile || analyze.raceProfile.type !== 'dry' || !(analyze.maxRain > 0) || !(totalLaps > 0)) return null;
 const ev = rainPolicyEvidence();
 let breakEven = null;
 if (ev.dryTyrePenalty != null && ev.rainTyrePenalty != null && pitLoss > 0) {
 const gain = ev.dryTyrePenalty - ev.rainTyrePenalty;
 breakEven = gain > 0 ? (2 * pitLoss) / gain : Infinity;
 }
 const stayOut = breakEven == null || breakEven >= (lapsPerPeriod || 0);
 return { stayOut, wait: stayOut ? totalLaps : null, breakEven, ev };
 }
 function rainWaitLine(plan) {
 if (!plan) return '';
 const ev = plan.ev;
 const bits = [];
 if (ev.dryWindows) bits.push(`windows forecast more likely dry rained in ${ev.dryRained} of ${ev.dryWindows}`);
 if (ev.dryTyrePenalty != null) bits.push(`dry tyres in rain cost ${ev.dryTyrePenalty.toFixed(1)}s/lap (${ev.nDry} race${ev.nDry !== 1 ? 's' : ''})`);
 if (ev.rainTyrePenalty != null) bits.push(`Rain tyres in rain ${ev.rainTyrePenalty.toFixed(1)}s/lap`);
 const evidence = bits.length ? ` Your log: ${bits.join(', ')}.` : ' Your log has no rain on dry tyres yet - checked again after every race.';
 const head = plan.stayOut
 ? `☔ If it rains: stay out on dry tyres (wait ${plan.wait} laps before pitting for Rain). No forecast window is more likely wet than dry, so the plan runs dry; other managers don't switch tyres for a passing shower.`
 : `☔ If it rains: GPRO's default wait kept - in your log, ${plan.breakEven.toFixed(0)}+ laps of rain already pay back pitting to Rain and back, and one forecast window is longer than that.`;
 return `<div style="font-size:9px;color:#9ca3af;margin-top:4px;">${head}${evidence} Own heuristic.</div>`;
 }

 // ---- part failures: learned from GPRO's own "Technical problems" (v6.38.3) ----
 // GPRO wiki (Technical Problems / Update Car): a part can fail at any wear, even new, and the
 // chance rises with wear; 100% does not stop a car starting. No curve is published. So "will this
 // part break" comes from this manager's own failures: the lowest wear at which a part has broken
 // becomes the fail line (default 100). Failures below FAILURE_WEAR_FLOOR count as random (forum
 // TopicId 1681: an admin called a ~67-70% failure "normal unlucky random"), so one freak failure
 // can't flag every part. First data point: S113 R8 Brands Hatch, Cooling L1 91% at the start
 // broke on lap 57 of 75 (~98%), then +3 s/lap for 19 laps, P5 -> P8.
 const FAILURE_WEAR_FLOOR = 90; // own cut-off between "worn out" and "random" failures
 const USER_REPLACE_LINE = 95;
 const FAIL_LINE = () => partFailureEvidence().line;
 const PROBLEM_PART_WORDS = [['chassis', 'Chassis'], ['engine', 'Engine'], ['front wing', 'Front Wing'], ['rear wing', 'Rear Wing'], ['underbody', 'Underbody'],
 ['sidepod', 'Sidepods'], ['cooling', 'Cooling'], ['gear', 'Gearbox'], ['brake', 'Brakes'], ['suspension', 'Suspension'], ['electronic', 'Electronics']];
 function partFromProblemText(txt) {
 const low = String(txt || '').toLowerCase();
 const hit = PROBLEM_PART_WORDS.find(([w]) => low.includes(w));
 return hit ? hit[1] : null;
 }
 // Wear when it broke = start + race wear x lap/laps. The finish reading is capped at 100, so for a
 // part that ended at 100 this is a lower bound (it may have been more worn).
 function partFailureEvidence() {
 const fails = [];
 getRaceLog().forEach((r) => {
 (r.techProblems || []).forEach((tp) => {
 const i = PART_NAMES.indexOf(tp.part);
 if (i < 0 || !r.startWear || !r.finishWear || !(r.laps > 0)) return;
 const wearAt = r.startWear[i] + (r.finishWear[i] - r.startWear[i]) * Math.min(1, tp.lap / r.laps);
 fails.push({ season: r.season, race: r.race, track: r.track, part: tp.part, lap: tp.lap, wearAt: Math.round(wearAt * 10) / 10, secPerLap: r.carProblemLoss || null });
 });
 });
 const worn = fails.filter((f) => f.wearAt >= FAILURE_WEAR_FLOOR);
 // The user's own guide (rejca.cz/gpro, "Replacement Threshold"): replace a part "only when it is
 // projected to exceed 95% wear after the race" - the line never sits above that; a logged failure
 // lower than 95 moves it down.
 const line = Math.min(USER_REPLACE_LINE, worn.length ? Math.floor(Math.min(...worn.map((f) => f.wearAt))) : USER_REPLACE_LINE);
 return { fails, line, basis: worn.length ? worn.reduce((a, f) => (f.wearAt < a.wearAt ? f : a)) : null };
 }
 function failLineNote() {
 const ev = partFailureEvidence();
 if (!ev.basis) return '';
 const b = ev.basis;
 return `<div style="font-size:9px;color:#9ca3af;margin-top:4px;">📒 A part counts as failing when it would end the race at ${ev.line}%+ (your guide: replace above 95%) - your ${esc(b.part)} broke at ~${b.wearAt}% (${esc(b.track)}, S${b.season} R${b.race}, lap ${b.lap}${b.secPerLap ? `, then ${b.secPerLap.toFixed(1)} s/lap slower` : ''}). GPRO publishes no failure curve; this line moves with every failure logged.</div>`;
 }
 // What a stop really cost: (pit lap + out lap) - 2 x the median clean dry lap of the race. Stops
 // whose pit/out lap also carries a mistake or problem are skipped. S113 R8 Brands Hatch: L22
 // 1:32.3 + L23 1:59.3 vs ~1:21.0 -> ~50 s, double GAPP's 25.5 s pit time.
 function measuredPitLoss(rec) {
 const rows = (rec.lapRows || []).filter((r) => r.lap > 1 && r.time);
 const byLap = {}; rows.forEach((r) => { byLap[r.lap] = r; });
 const pitLaps = new Set((rec.pits || []).flatMap((p) => [p.lap, p.lap + 1]));
 const clean = rows.filter((r) => !pitLaps.has(r.lap) && !r.boost && (!r.event || r.event === '-') && !/rain/i.test(r.weather || ''));
 if (clean.length < 5) return null;
 const base = medianOf(clean.map((r) => r.time));
 const losses = (rec.pits || []).map((p) => {
 const a = byLap[p.lap], b = byLap[p.lap + 1];
 if (!a || !b || /mistake|problem/i.test(`${a.event} ${b.event}`)) return null;
 return a.time + b.time - 2 * base;
 }).filter((x) => x != null && x > 0);
 return losses.length ? Math.round(medianOf(losses) * 10) / 10 : null;
 }
 function pitLossEvidence() {
 const v = getRaceLog().map((r) => r.pitLossMeasured).filter((x) => x > 0);
 return v.length ? { median: medianOf(v), n: v.length } : null;
 }
 // Seconds per lap a technical problem cost: median "Car problem" lap vs the median clean lap of the
 // same stint before it.
 function carProblemLoss(rec) {
 const rows = (rec.lapRows || []).filter((r) => r.lap > 1 && r.time);
 const hit = rows.filter((r) => /car problem/i.test(r.event || ''));
 if (hit.length < 3) return null;
 const first = Math.min(...hit.map((r) => r.lap));
 const lastPit = Math.max(0, ...(rec.pits || []).map((p) => p.lap).filter((l) => l < first));
 const before = rows.filter((r) => r.lap > lastPit + 1 && r.lap < first && !r.boost && (!r.event || r.event === '-') && !/rain/i.test(r.weather || ''));
 if (before.length < 3) return null;
 return Math.round((medianOf(hit.map((r) => r.time)) - medianOf(before.map((r) => r.time))) * 100) / 100;
 }

 // ---- the field: RaceSummary.asp (v6.40.0) ----
 // Every race report links its group's race summary ("Race summary -> RaceSummary.asp?Group=Rookie -
 // 40&Season=113&Race=9"): position, manager, race time/gap, laps, pitstops, best lap, best pit time
 // for every car. Logged with the race so "why did I finish where I did" is answered from data:
 // pace gap to the winner, pit time vs the field, stop counts of the cars ahead. S113 R9
 // Slovakiaring: everyone in the top 4 stopped twice; the winner's best lap was 1.45 s faster and our
 // best pit 26.4 s vs 21-25 s for most of the field.
 function raceSummaryHref(doc) {
 const a = Array.from(doc.querySelectorAll('a[href*="RaceSummary.asp"]'))[0];
 // The href carries raw spaces ("Group=Rookie - 40").
 return a ? encodeURI(a.getAttribute('href')) : null;
 }
 function parseRaceSummaryDoc(doc) {
 const rows = [];
 doc.querySelectorAll('tr').forEach((tr) => {
 const c = Array.from(tr.children).map((td) => td.textContent.replace(/\s+/g, ' ').trim());
 const pos = /^(\d+)\.$/.exec(c[0] || '');
 if (!pos) return;
 // race time / gap: "1h35:02.105", "+ 1:18.734", "+ 41.053" or "+ 1 lap" - NOT the places-gained column ("+3")
 const ti = c.findIndex((x) => /^(\d+h)?\d+:\d{2}\.\d{3}$|^\+\s*(\d+:)?\d+\.\d+$|^\+\s*\d+\s*laps?$/i.test(x));
 // best lap = first lap-time cell AFTER the race time (a sub-1h winner's time has the same shape)
 const bl = c.findIndex((x, i) => i > ti && /^\d+:\d{2}\.\d{3}$/.test(x));
 const pit = c.slice().reverse().find((x) => /^\d+(\.\d+)?s$/.test(x));
 if (ti < 1 || bl < 0) return;
 const ints = c.slice(ti + 1, bl).filter((x) => /^\d+$/.test(x)).map(Number);
 rows.push({ pos: +pos[1], name: c[ti - 1], time: c[ti], laps: ints[0] != null ? ints[0] : null, stops: ints[1] != null ? ints[1] : null,
 bestLap: lapSeconds(c[bl]), bestPit: pit ? parseFloat(pit) : null });
 });
 return rows.length ? rows : null;
 }
 // Seconds behind the winner from the summary's "1h35:02.105" / "+ 1:27.667" (lapped cars: null).
 function gapSeconds(t) {
 const m = /^\+\s*(?:(\d+):)?(\d+\.\d+)$/.exec(String(t || '').trim());
 return m ? (+(m[1] || 0)) * 60 + parseFloat(m[2]) : null;
 }
 function fieldReport(rec) {
 const f = rec && rec.field;
 if (!f || !f.length || !rec.finishPos) return null;
 const me = f.find((r) => r.pos === rec.finishPos);
 const win = f.find((r) => r.pos === 1);
 if (!me || !win) return null;
 const ahead = f.filter((r) => r.pos < me.pos);
 const pits = f.map((r) => r.bestPit).filter((x) => x > 0);
 const gap = me.pos === 1 ? 0 : gapSeconds(me.time);
 return {
 pos: me.pos, gap, perLap: gap != null && rec.laps ? gap / rec.laps : null,
 bestLapGap: me.bestLap && win.bestLap ? me.bestLap - win.bestLap : null,
 myPit: me.bestPit, fieldPit: pits.length ? medianOf(pits) : null, bestFieldPit: pits.length ? Math.min(...pits) : null,
 myStops: me.stops, aheadStops: ahead.map((r) => r.stops),
 };
 }
 function fieldReportHtml(rec) {
 const r = fieldReport(rec);
 if (!r) return '';
 const bits = [];
 if (r.gap != null && r.pos > 1) bits.push(`${r.gap.toFixed(1)} s behind the winner (${r.perLap.toFixed(2)} s/lap)`);
 if (r.bestLapGap != null) bits.push(`best lap ${r.bestLapGap >= 0 ? '+' : ''}${r.bestLapGap.toFixed(2)} s vs the winner's`);
 if (r.myPit && r.fieldPit) bits.push(`best pit ${r.myPit.toFixed(1)} s vs field median ${r.fieldPit.toFixed(1)} s (best ${r.bestFieldPit.toFixed(1)} s)`);
 if (r.aheadStops.length) bits.push(`cars ahead stopped ${r.aheadStops.join('/')} times, you ${r.myStops}`);
 return mkSection('Against the field', `<div style="font-size:10px;color:#d1d5db;">P${r.pos}: ${bits.join(' · ')}.</div>`);
 }

 // ---- post-race review: the saved plan vs what happened (v6.43.0) ----
 // Every item the engine predicted is graded against the race report, so a wrong prediction shows up
 // on its own (instead of the user having to find it) and each line names what learns from it.
 function raceReview(rec) {
 const plan = rec && rec.forecast && rec.forecast.plan;
 const items = [];
 const add = (ok, text, learns) => items.push({ ok, text, learns: learns || null });
 if (!plan) return { items, plan: null };
 // pit laps
 const actualPits = (rec.pits || []).map((p) => p.lap);
 if (plan.stopLaps && plan.stopLaps.length) {
 const diffs = plan.stopLaps.map((l, i) => actualPits[i] != null ? actualPits[i] - l : null);
 const sameCount = actualPits.length === plan.stopLaps.length;
 const maxOff = Math.max(0, ...diffs.filter((d) => d != null).map(Math.abs));
 add(sameCount && maxOff <= 1, `Pits: planned ${plan.stopLaps.map((l) => 'L' + l).join('/')} → raced ${actualPits.map((l) => 'L' + l).join('/') || 'none'}${sameCount ? '' : ` (${actualPits.length} stops vs ${plan.stopLaps.length} planned)`}`, 'fuel-rate calibration');
 }
 // start tyre
 const startTyre = (rec.rainEvidence && rec.rainEvidence.startTyres) || (rec.stintInfo && rec.stintInfo[0] && rec.stintInfo[0].compound) || null;
 if (plan.startTyre && startTyre) add(plan.startTyre === startTyre, `Start tyre: planned ${plan.startTyre}, raced ${startTyre}`);
 // fuel rate
 const st = raceStints(rec).filter((x) => x.fuelUsed != null && x.laps >= 5 && !x.wetLaps);
 if (plan.fuelPerLap && st.length) {
 const obs = st.reduce((a, x) => a + x.fuelUsed, 0) / st.reduce((a, x) => a + x.laps, 0);
 const r = obs / plan.fuelPerLap;
 add(Math.abs(r - 1) <= 0.04, `Fuel: planned ${plan.fuelPerLap.toFixed(2)} L/lap, used ${obs.toFixed(2)} incl. boost (${r >= 1 ? '+' : ''}${((r - 1) * 100).toFixed(0)}%)`, 'fuel-rate calibration');
 }
 // tyre life
 const tw = raceStints(rec).filter((x) => x.tyrePerLap != null && x.laps >= 5 && !x.wetLaps);
 if (plan.lifeLaps && tw.length) {
 const perLap = tw.reduce((a, x) => a + x.tyrePerLap * x.laps, 0) / tw.reduce((a, x) => a + x.laps, 0);
 const obsLife = perLap > 0 ? Math.floor((100 - tyreWearLimit(plan.compound === 'Rain')) / perLap) : null;
 if (obsLife) add(Math.abs(obsLife - plan.lifeLaps) <= Math.max(3, plan.lifeLaps * 0.1), `Tyres (${esc(plan.compound || '?')}): planned ~${plan.lifeLaps} laps a set, raced ${perLap.toFixed(2)} %/lap = ~${obsLife} laps${obsLife > plan.lifeLaps * 1.25 && plan.stops > 0 ? ' - fewer stops were possible' : ''}`, 'tyre-wear calibration');
 }
 // part wear + failures
 if (plan.partWear && rec.startWear && rec.finishWear) {
 const off = [];
 plan.partWear.forEach((p) => {
 const i = PART_NAMES.indexOf(p.name);
 if (i < 0 || rec.finishWear[i] >= 100 || !(p.race > 0)) return;
 const actual = rec.finishWear[i] - rec.startWear[i];
 const ratio = actual / p.race;
 if (ratio < 0.8 || ratio > 1.25) off.push(`${p.name} ${actual}% vs ${p.race}%`);
 });
 add(!off.length, off.length ? `Part wear off by >20%: ${off.join(', ')}` : 'Part wear within 20% of the prediction on every part', 'part-wear calibration');
 }
 (rec.techProblems || []).forEach((tp) => {
 const pw = tp.part && plan.partWear ? plan.partWear.find((p) => p.name === tp.part) : null;
 const predEnd = pw ? pw.start + pw.race : null;
 add(false, `Lap ${tp.lap}: ${esc(tp.text)}${predEnd != null ? ` - predicted to end at ${Math.round(predEnd)}% (fail line was ${plan.failLine}%)` : ''}`, 'part-failure line');
 });
 // weather
 const ws = rec.forecast && rec.forecast.windows;
 if (ws && rec.rainEvidence) {
 const wetLaps = rec.rainEvidence.wetLapList || [];
 add(true, wetLaps.length ? `Weather: rain on L${wetLaps[0]}-L${wetLaps[wetLaps.length - 1]} (${wetLaps.length} laps)${rec.rainEvidence.startWet ? `, stopped before L${rec.rainEvidence.rainStopLap}` : ''}` : 'Weather: dry all race', 'forecast evidence');
 }
 // result vs the field
 const fr = fieldReport(rec);
 if (fr && fr.pos > 1) add(false, `P${rec.startPos} → P${fr.pos}: ${fr.perLap != null ? `${fr.perLap.toFixed(2)} s/lap off the winner` : ''}${fr.bestLapGap != null ? `, best lap +${fr.bestLapGap.toFixed(2)} s` : ''}${fr.myPit && fr.fieldPit ? `, pit ${fr.myPit.toFixed(1)} s vs field ${fr.fieldPit.toFixed(1)} s` : ''}`);
 else if (fr) add(true, `Won from P${rec.startPos}`);
 return { items, plan };
 }
 function raceReviewHtml(rec) {
 const r = raceReview(rec);
 if (!r.plan) return mkRec('No saved plan for this race (Race Setup saves it from v6.43.0) - only the race data is logged.', 'info');
 return mkSection('Plan vs reality', `<div style="font-size:10px;line-height:1.55;color:${PALETTE.text};">` +
 r.items.map((x) => `${x.ok ? '✅' : '⚠'} ${x.text}${x.learns ? ` <span style="color:${PALETTE.textDim};font-size:9px;">→ ${x.learns}</span>` : ''}`).join('<br>') +
 `</div><div style="font-size:9px;color:${PALETTE.textDim};margin-top:4px;">Every ⚠ line is a prediction the engine now corrects from this race's data.</div>`);
 }
 // ---- what the engine has learned so far (one place, measured vs assumed) ----
 function engineLearningStatus() {
 const rows = [];
 const row = (name, value, basis) => rows.push({ name, value, basis });
 const pw = partWearCalibration();
 const ramp = (n) => (n >= MIN_WEAR_CAL_RACES ? 'full' : `learning ${n}/${MIN_WEAR_CAL_RACES}`);
 row('Part wear', pw.avg != null ? `×${(+pw.avg).toFixed(2)} vs GAPP` : 'GAPP', `${pw.races} dry race${pw.races !== 1 ? 's' : ''}${pw.active ? ` (${ramp(pw.races)})` : ''}`);
 const fc = fuelRateCalibration();
 row('Fuel per lap', fc.factor != null ? `×${fc.factor.toFixed(3)} vs GAPP` : 'GAPP', `${fc.races} race${fc.races !== 1 ? 's' : ''}${fc.active ? ` (${ramp(fc.races)})` : ''}`);
 const tc = tyreWearCalibration();
 row('Tyre wear', tc.factor != null ? `×${tc.factor.toFixed(3)} vs GAPP` : 'GAPP', `${tc.races} race${tc.races !== 1 ? 's' : ''}${tc.active ? ` (${ramp(tc.races)})` : ''}`);
 const fe = partFailureEvidence();
 row('Part fail line', `${fe.line}%`, `your guide's 95%${fe.basis ? `; ${fe.basis.part} broke at ~${fe.basis.wearAt}% (S${fe.basis.season} R${fe.basis.race})` : ''}`);
 const pl = pitLossEvidence();
 row('Cost of a stop', pl ? `${pl.median.toFixed(1)} s` : 'GAPP pit time', pl ? `${pl.n} race${pl.n !== 1 ? 's' : ''} measured` : 'not measured yet');
 const rp = rainPolicyEvidence();
 row('Rain on dry tyres', rp.dryTyrePenalty != null ? `+${rp.dryTyrePenalty.toFixed(1)} s/lap` : 'unknown', rp.nDry ? `${rp.nDry} race${rp.nDry !== 1 ? 's' : ''}` : 'no race with rain on dry tyres yet');
 const fb = forecastBandEvidence();
 row('Forecast vs rain', fb.races ? fb.bands.map((b) => `${b.lo}-${b.hi}%: ${b.rained}/${b.windows}`).join(', ') : 'none', `${fb.races} race${fb.races !== 1 ? 's' : ''}; wet only when rain is more likely than not (range midpoint > 50%)`);
 const ws = wetStartEvidence();
 row('Wet start lasts', ws.medianLaps != null ? `~${ws.medianLaps} laps` : 'unknown', ws.n ? `${ws.n} wet start${ws.n !== 1 ? 's' : ''}` : 'guide default (dry start)');
 const rs = rainStartEvidence();
 row('Rain starts at', `${Math.round(rs.frac * 100)}% into its window`, rs.n ? `${rs.n} race${rs.n !== 1 ? 's' : ''}` : 'assumption (mid-window) until logged');
 const tl = testingLedger();
 row('Testing', tl.rate ? `${tl.rate.per100.toFixed(1)} CCP / 100 laps` : `${tl.laps} laps logged`, tl.rate ? `${tl.rate.laps} landed laps` : 'conversion not measured yet');
 return rows;
 }
 function engineLearningHtml() {
 const rows = engineLearningStatus();
 return mkSection('What the engine has learned', `<table style="width:100%;border-collapse:collapse;font-size:10px;">` +
 rows.map((r) => `<tr><td style="padding:2px 4px;color:${PALETTE.textDim};">${esc(r.name)}</td><td style="padding:2px 4px;color:${PALETTE.text};font-weight:600;">${esc(r.value)}</td><td style="padding:2px 4px;color:${PALETTE.textDim};font-size:9px;">${esc(r.basis)}</td></tr>`).join('') +
 `</table><div style="font-size:9px;color:${PALETTE.textDim};margin-top:4px;">Every number here comes from your own race reports and testing pages; anything not yet measured says so.</div>`);
 }

 function trackMemoryLine(trackName) {
 if (!trackName) return null;
 const key = (lookupGappTrack(trackName, 'wearData') || {}).key || trackName;
 const recs = getRaceLog().filter((r) => ((lookupGappTrack(r.track, 'wearData') || {}).key || r.track) === key);
 if (!recs.length) return null;
 return recs.map((r) => {
 const st = raceStints(r);
 const byComp = {};
 st.filter((s) => s.tyrePerLap != null).forEach((s) => { const c = s.compound || '?'; byComp[c] = byComp[c] || { wear: 0, laps: 0 }; byComp[c].wear += 100 - s.tyreEnd; byComp[c].laps += s.laps; });
 const tyre = Object.keys(byComp).map((c) => `${c} ${(byComp[c].wear / byComp[c].laps).toFixed(1)}%/lap`).join(', ');
 const fuel = st.filter((s) => s.fuelUsed != null && s.laps > 0);
 const totF = fuel.reduce((a, s) => a + s.fuelUsed, 0), totL = fuel.reduce((a, s) => a + s.laps, 0);
 const su = r.raceSetup ? `, setup ${r.raceSetup.fw}/${r.raceSetup.rw}/${r.raceSetup.eng}/${r.raceSetup.bra}/${r.raceSetup.gear}/${r.raceSetup.susp}` : '';
 return `S${r.season} R${r.race}: ${st.length - 1} stop${st.length - 1 !== 1 ? 's' : ''}${r.startPos ? `, P${r.startPos}→P${r.finishPos}` : ''}${totL ? `, ${(totF / totL).toFixed(2)} L/lap` : ''}${tyre ? `, ${tyre}` : ''}${su}`;
 }).join(' · ');
 }



 // Per-track wear data is PRIMARY here whenever the track is found (falls back to our
 // Montreal-only calibration otherwise). NOTE: a numeric check at Montreal found GAPP's numbers
 // run a consistent ~25-30% higher than our our calibrated model calibration across all 11 parts - own
 // calibration is attached as `ownRaceWear` for display so the discrepancy stays visible.
 function calcPartsWear(carData, driver, ctr, trackName) {
 if (!carData) return null;
 const driverFactor = calcDriverWearFactor(driver);
 const gappWear = lookupGappTrack(trackName, 'wearData');
 const levelFactors = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.gapp) ? GPRO_DATA.gapp.levelFactors : null;
 const parts = PART_NAMES.map((name, i) => {
 const lvl = parseInt(carData[PART_LVL_KEYS[i]]) || 0;
 const wear = parseInt(carData[PART_WEAR_KEYS[i]]) || 0;
 const ownRaceWear = ownPartRaceWear(name, driverFactor, ctr);
 const gappRaceWear = gappPartRaceWear(gappWear, levelFactors, i, lvl, ctr, driverFactor);
 const raceWear = gappRaceWear !== null ? gappRaceWear : ownRaceWear;
 const endWear = wear + raceWear;
 return { name, lvl, wear, raceWear, endWear, over: endWear > 100, level: lvl, gappRaceWear, ownRaceWear };
 });
 return parts;
 }

 // ============================================================
 // UPDATE CAR DOM PARSER
 // ============================================================
 // Parses real dropdown data from UpdateCar.asp page for accurate costs
 function parseUpdateCarDOM(root) {
 root = root || document;
 // A fetched copy (background refresh) has no layout, so innerText would run its cells together -
 // docToText rebuilds the tab/newline structure the live page's innerText has.
 const pageText = root === document ? root.body.innerText : docToText(root);
 const result = { parts: [], cash: 0 };

 // First try direct DOM element containing "Current account balance"
 const allPs = root.querySelectorAll('p');
 for (const p of allPs) {
 const txt = p.textContent || '';
 if (/current account balance/i.test(txt)) {
 const m = txt.match(/\$([\d.]+)/);
 if (m) {
 const v = parseGproCash(m[0]);
 if (v > 100) { result.cash = v; break; }
 }
 }
 }

 // Fallback: try text patterns on body (handles dot and comma separators)
 if (result.cash === 0) {
 const allText = pageText;
 const cashPatterns = [
 /Current account balance:\s*\$?([\d.,]+)/i,
 /Account balance:\s*\$?([\d.,]+)/i,
 /Balance:\s*\$?([\d.,]+)/i,
 /Cash:\s*\$?([\d.,]+)/i,
 /Money:\s*\$?([\d.,]+)/i,
 /Available:\s*\$?([\d.,]+)/i,
 ];
 for (const pat of cashPatterns) {
 const m = allText.match(pat);
 if (m) {
 const v = parseGproCash(m[0]);
 if (v > 100) { result.cash = v; break; }
 }
 }
 }

 // Real bug fixed 2026-07-31: removed a third fallback that took the LARGEST dollar amount
 // anywhere on the page as "cash" if the two targeted patterns above both failed. UpdateCar.asp
 // is full of dollar figures that aren't cash - every part's upgrade/replace option carries its
 // own cost (e.g. a level-9 part option can run into the millions, easily larger than the real
 // balance) - so this could silently report a part's price as the account balance. A wrong
 // number for a financial figure is worse than no number: better to return 0 (falls through to
 // the last known-good cached value) than guess.
 // Find all part rows - each has a select dropdown (name="BuyChassis", "BuyEngine", etc. on UpdateCar.asp)
 const selects = root.querySelectorAll('select[name^="Buy"], select[id^="Buy"]');
 const nameMap = {
 'BuyChassis': 'Chassis', 'BuyEngine': 'Engine', 'BuyFWing': 'Front Wing',
 'BuyRWing': 'Rear Wing', 'BuyUnderbody': 'Underbody', 'BuySidepods': 'Sidepods',
 'BuyCooling': 'Cooling', 'BuyGear': 'Gearbox', 'BuyBrakes': 'Brakes',
 'BuySusp': 'Suspension', 'BuyElectronics': 'Electronics',
 };
 selects.forEach(sel => {
 const key = sel.name || sel.id;
 const partName = nameMap[key];
 if (!partName) return;
 const opts = [];
 Array.from(sel.options).forEach(opt => {
 if (opt.value === '0' || opt.value === '') return;
 const text = opt.text.trim();
 const costMatch = text.match(/\$([\d.,]+)/);
 const wearMatch = text.match(/Wear:\s*(\d+)%/);
 const lvlMatch = text.match(/level\s*(\d+)/i);
 opts.push({
 text,
 value: parseInt(opt.value) || 0,
 cost: costMatch ? parseInt(costMatch[1].replace(/[.,]/g, '')) : 0,
 wear: wearMatch ? parseInt(wearMatch[1]) : null,
 newLvl: lvlMatch ? parseInt(lvlMatch[1]) : null,
 isDowngrade: text.toLowerCase().includes('downgrade'),
 isReplace: text.toLowerCase().includes('replace'),
 });
 });
 let currentLevel = 0;
 let currentWear = 0;
 // Real bug fixed 2026-08-13: `currentWear === 0` was used as the "not found yet, keep trying"
 // signal both within this row parse and in the page-wide text fallback below - but 0% is a
 // completely legitimate, common wear value (freshly-bought/replaced part, or start of a new
 // Rookie season where every part is Level 1 at 0% wear - confirmed live via a screenshot showing
 // exactly that state). Treating "found 0%" the same as "found nothing" meant a correctly-parsed
 // 0% got silently overwritten by a second, greedier check (or the page-wide regex fallback further
 // down) that could latch onto an unrelated number-then-percent elsewhere on the page (an upgrade
 // option's cost, a performance stat, etc) - explaining wildly wrong wear numbers on a car that was
 // actually untouched. `wearFound`/`levelFound` now track discovery explicitly, independent of
 // what the discovered value happens to be.
 let wearFound = false;
 let levelFound = false;
 const row = sel.closest('tr');
 if (row) {
 const cells = row.querySelectorAll('td');
 cells.forEach(td => {
 if (td.querySelector('select')) return; // skip the dropdown cell - its option text contains stray "%" matches
 const t = td.textContent.trim();
 const wearFont = td.querySelector('font[color]');
 if (!wearFound && wearFont) {
 const wm = wearFont.textContent.match(/(\d+)%/);
 if (wm) { currentWear = parseInt(wm[1]) || 0; wearFound = true; }
 }
 if (!wearFound) {
 const wm2 = t.match(/(\d{1,3})%/);
 if (wm2) {
 const val = parseInt(wm2[1]);
 if (val >= 0 && val <= 100) { currentWear = val; wearFound = true; }
 }
 }
 });
 const selectCell = sel.closest('td');
 if (selectCell && selectCell.previousElementSibling) {
 const prevTd = selectCell.previousElementSibling;
 const lvlText = prevTd.textContent.trim();
 const lvlM = lvlText.match(/(\d+)/);
 if (lvlM) { currentLevel = parseInt(lvlM[1]) || 0; levelFound = true; }
 }
 if (!levelFound) {
 const allCells = Array.from(cells);
 for (let ci = 0; ci < allCells.length; ci++) {
 const t = allCells[ci].textContent.trim();
 if (/^\d{1,2}$/.test(t) && parseInt(t) > 0 && parseInt(t) <= 10) {
 const nextCell = allCells[ci + 1];
 if (nextCell && nextCell.querySelector('select')) {
 currentLevel = parseInt(t) || 0;
 levelFound = true;
 break;
 }
 }
 }
 }
 }
 result.parts.push({ name: partName, opts, currentLevel, currentWear, wearFound, levelFound });
 });

 if (result.parts.length > 0) {
 const missingLvl = result.parts.filter(p => !p.levelFound).length;
 const missingWear = result.parts.filter(p => !p.wearFound).length;
 logDebug(`DOM parse: ${result.parts.length} parts found, ${missingLvl} missing levels, ${missingWear} missing wear`);
 } else {
 logError('DOM parse: NO selects found with name/id starting with "Buy"');
 logDebug('All selects on page:', Array.from(root.querySelectorAll('select')).map(s => s.name || s.id || '(unnamed)').join(', '));
 }

 // Text-based fallback: only for parts where the primary parse genuinely found nothing
 // (levelFound/wearFound false) - NOT wherever the found value happens to be 0, which is a
 // legitimate real reading (see wearFound comment above). Using `=== 0` here previously let a
 // correct 0% wear get silently clobbered by whatever number-then-percent this greedy regex
 // happened to match next on the page.
 const textFallbackParts = result.parts.filter(p => !p.levelFound || !p.wearFound);
 if (textFallbackParts.length > 0) {
 const allText = pageText;
 for (const p of textFallbackParts) {
 if (!p.levelFound) {
 const nameEsc = p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
 const lvlRe = new RegExp(nameEsc + '[:\\s]+(\\d{1,2})\\b', 'i');
 const m = allText.match(lvlRe);
 if (m) {
 const v = parseInt(m[1]);
 if (v > 0 && v <= 10) { p.currentLevel = v; p.levelFound = true; logDebug(`Text fallback: ${p.name} level ${v}`); }
 }
 }
 if (!p.wearFound) {
 const nameEsc = p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
 const wearRe = new RegExp(nameEsc + '.*?(\\d{1,3})%', 'is');
 const m = allText.match(wearRe);
 if (m) {
 const v = parseInt(m[1]);
 if (v >= 0 && v <= 100) { p.currentWear = v; p.wearFound = true; logDebug(`Text fallback: ${p.name} wear ${v}%`); }
 }
 }
 }
 }

 // If still no parts found, try scanning ALL table rows on the page
 if (result.parts.length === 0) {
 logDebug('Trying table row fallback for levels...');
 const allRows = root.querySelectorAll('tr');
 for (const row of allRows) {
 const tds = row.querySelectorAll('td');
 if (tds.length < 3) continue;
 const rowText = row.textContent;
 for (const name of PART_NAMES) {
 if (!rowText.toLowerCase().includes(name.toLowerCase())) continue;
 const existing = result.parts.find(p => p.name === name);
 if (existing && existing.currentLevel > 0) continue;
 const numbers = [];
 tds.forEach(td => {
 const t = td.textContent.trim();
 if (/^\d{1,2}$/.test(t)) numbers.push(parseInt(t));
 });
 const sel = row.querySelector('select');
 if (sel && numbers.length > 0) {
 const lvl = numbers.find(n => n > 0 && n <= 10);
 if (lvl !== undefined) {
 if (existing) { existing.currentLevel = lvl; existing.levelFound = true; }
 else result.parts.push({ name, opts: [], currentLevel: lvl, currentWear: 0, levelFound: true, wearFound: false });
 logDebug(`Table fallback: ${name} level ${lvl}`);
 }
 }
 }
 }
 }

 // Also parse car character (Power/Handling/Acceleration) from DOM
 const allText = pageText;
 const charMatch = allText.match(/Power[:\s]*(\d+).*?Handling[:\s]*(\d+).*?Acceleration[:\s]*(\d+)/is);
 if (charMatch) {
 result.carPower = parseInt(charMatch[1]) || 0;
 result.carHandling = parseInt(charMatch[2]) || 0;
 result.carAcceleration = parseInt(charMatch[3]) || 0;
 }
 // GPRO allows ONE car update per race: afterwards the page says "You've already updated your car"
 // and Update/Undo are disabled (read live 2026-11-21) - nothing can be replaced until the race.
 result.updateLocked = /already updated your car/i.test(pageText);

 return result;
 }

 // ============================================================
 // CAR UPGRADE RECOMMENDER
 // ============================================================
  // League-specific targets - D.carTargets has real per-league part-level tables
  // (Rookie/Amateur/Pro/Master/Elite, all same {target,parts,notes} shape), now actually usable
  // since detectLeagueFresh() gives the real league instead of assuming Amateur. Falls back to
  // Amateur's targets if the league is unknown/unset or GPRO_DATA didn't
 // load, same as before this change - so behavior for anyone not yet passing a real league is
 // unchanged.
 const AMATEUR_CAR_TARGETS = {
 'Chassis': 5, 'Engine': 5, 'Front Wing': 5, 'Rear Wing': 5,
 'Underbody': 5, 'Sidepods': 5, 'Cooling': 5, 'Gearbox': 5,
 'Brakes': 5, 'Suspension': 5, 'Electronics': 5,
 };
 function getLeagueCarTargets(league) {
 const fromData = typeof GPRO_DATA !== 'undefined' && GPRO_DATA.carTargets && GPRO_DATA.carTargets[league];
 if (fromData && fromData.parts) return fromData;
 const amateur = typeof GPRO_DATA !== 'undefined' && GPRO_DATA.carTargets && GPRO_DATA.carTargets.Amateur;
 return (amateur && amateur.parts) ? amateur : { parts: AMATEUR_CAR_TARGETS, notes: '' };
 }
 const UPGRADE_PRIORITY = D.upgradePriority || {
 'Engine': 1, 'Brakes': 2, 'Chassis': 3, 'Front Wing': 3, 'Rear Wing': 3,
 'Suspension': 4, 'Gearbox': 4, 'Electronics': 5, 'Underbody': 6, 'Sidepods': 6, 'Cooling': 6,
 };

 // ============================================================
 // SEASON TRACK DATA — loaded from gpro-data.js via @require
 // Merges track profiles with wear intensity from separate map
 // ============================================================
 const _rawTracks = D.tracks || {};
 const _wearIntensity = D.trackWearIntensity || {};
 const SEASON_TRACKS = {};
 for (const [name, data] of Object.entries(_rawTracks)) {
 SEASON_TRACKS[name] = { ...data, wearIntensity: _wearIntensity[name] || data.wearIntensity || 1.0 };
 }

 function lookupSeasonTrack(trackName) {
 if (!trackName) return null;
 const tracks = SEASON_TRACKS;
 // Match by partial name (e.g. "Montreal" matches "Montreal GP")
 for (const [key, data] of Object.entries(tracks)) {
 if (trackName.includes(key.split(' ')[0]) || key.includes(trackName.split(' ')[0])) {
 // GPRO_DATA.tracks (the normal, loaded path) has no wearIntensity field of its own - only
 // the rarely-hit hardcoded SEASON_TRACKS fallback did, so callers reading stData.wearIntensity
 // got `undefined` whenever GPRO_DATA loaded successfully (the common case). Fixed 2026-07-19
 // by merging in the previously-unused GPRO_DATA.trackWearIntensity table, which was sitting
 // dead with the exact same per-track values the fallback had.
 const wearIntensity = data.wearIntensity != null ? data.wearIntensity : (D.trackWearIntensity && D.trackWearIntensity[key]);
 return { name: key, ...data, wearIntensity };
 }
 }
 return null;
 }

 function lookupTrackInsight(trackName, league) {
 if (!trackName || typeof GPRO_DATA === 'undefined' || !GPRO_DATA.trackInsights) return null;
 const lg = league || (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.currentLeague) || 'Amateur';
 for (const [key, data] of Object.entries(GPRO_DATA.trackInsights)) {
 if (trackName.includes(key.split(' ')[0]) || key.includes(trackName.split(' ')[0])) {
 return data[lg] || null;
 }
 }
 return null;
 }


 // Fuzzy first-word match onto a plain-name data table (e.g. "A1-Ring GP" -> {key:'A1-Ring', ...}).
 // Mirrors lookupTrackInsight's matching so the Excel-port tables (trackPub/trackHistoryRisk) can be
 // resolved from the same DOM/API track strings. Returns {key, data} or null.
 function lookupPlainTrackTable(trackName, tableName) {
 if (!trackName || typeof GPRO_DATA === 'undefined' || !GPRO_DATA[tableName]) return null;
 const table = GPRO_DATA[tableName];
 const keys = Object.keys(table);
 // Exact name (ignoring a ' GP' suffix) before the first-word fuzzy match - the fuzzy loop
 // returned 'Paul Ricard' (short) for 'Paul Ricard Long GP'.
 const norm = (s) => String(s).toLowerCase().replace(/\s+gp$/, '').trim();
 const exact = keys.find((k) => norm(k) === norm(trackName));
 if (exact) return { key: exact, data: table[exact] };
 for (const key of keys) {
 if (trackName.includes(key.split(' ')[0]) || key.includes(trackName.split(' ')[0])) {
 return { key, data: table[key] };
 }
 }
 return null;
 }

 // Cost-efficiency helper for upgrades: computes PHA impact per level increase.
 // Uses the profileFactors (PHA contribution per part per level) to estimate how much
 // a level increase improves the car's PHA match for a given track.
 function calcUpgradePhaImpact(partName) {
 const pf = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.gapp) ? GPRO_DATA.gapp.profileFactors : null;
 if (!pf || !pf[partName]) return 0;
 const contrib = pf[partName]; // [power, handling, accel]
 return Math.abs(contrib[0]) + Math.abs(contrib[1]) + Math.abs(contrib[2]);
 }

 // Looks up a track in the GAPP-sourced dataset (trackData/wearData), fuzzy-matched by first word
 // (e.g. "Kaunas GP" -> "Kaunas", "Al-Ring GP" -> tries "A1-Ring" too since GPRO's league page and
 // GAPP's data spell it differently).
 function lookupGappTrack(trackName, table) {
 if (!trackName || typeof GPRO_DATA === 'undefined' || !GPRO_DATA.gapp || !GPRO_DATA.gapp[table]) return null;
 const data = GPRO_DATA.gapp[table];
 const keys = Object.keys(data);
 // Page names carry a ' GP' suffix ('Kyalami GP', 'Indianapolis Oval GP', 'Paul Ricard Long GP'),
 // so compare with that suffix stripped. Exact match first: the old substring loop returned
 // 'Indianapolis' (the ROAD course, listed first) for 'Indianapolis Oval', feeding the oval the
 // road course's setup/fuel/tyre/wear data, and 'Paul Ricard' (short) for 'Paul Ricard Long'.
 // Caught 2026-12-25 comparing the rejca calculator, which has separate rows for each layout.
 const normTrack = (s) => String(s).toLowerCase().replace(/\s+gp$/, '').trim();
 const nameNorm = normTrack(trackName);
 const exactKey = keys.find(k => normTrack(k) === nameNorm);
 if (exactKey) return { key: exactKey, values: data[exactKey] };
 const nameLower = trackName.toLowerCase();
 const firstWord = trackName.split(' ')[0];
 const firstWordLower = firstWord.toLowerCase();
 // Fuzzy fallback for unprefixed aliases: longest matching key wins, so a longer track name can
 // never fall to a shorter key that happens to be its prefix.
 const fuzzy = keys.filter((k) => {
 const kl = k.toLowerCase();
 return nameLower.includes(kl) || kl.includes(firstWordLower) || firstWord.replace(/^Al-/i, 'A1-').toLowerCase() === kl;
 }).sort((a, b) => b.length - a.length);
 return fuzzy.length ? { key: fuzzy[0], values: data[fuzzy[0]] } : null;
 }

 // The captured /TrackProfile is whatever TrackDetails.asp was read LAST - it can belong to an
 // earlier race. Every plan for a race must use THAT race's track (Q1/Q2/RaceSetup: the page's own
 // track name; UpdateCar: the home page's "Next race"). A mismatch is replaced by the race's own
 // published specs (D.trackPub - laps, tyre wear, power/handling/accel, overtaking, pit time).
 // Found 2026-11-11: an autopilot race confirm was rejected because the rain wait used another
 // track's lap count, and a 2-stop plan matches the default 'Medium' tyre wear, while Brands Hatch's
 // own 'Low' rating gives 1 stop.
 function trackKeyOf(name) {
 if (!name) return null;
 const g = lookupGappTrack(name, 'trackData');
 return g ? g.key : String(name).toLowerCase().replace(/\(.*?\)|\bgp\b/g, '').replace(/[^a-z]/g, '');
 }
 function trackFromPub(key) {
 const pub = key && D.trackPub && D.trackPub[key];
 if (!pub) return null;
 return { trackName: key, laps: pub.laps, timeInOutPits: pub.pitSec, trackPower: pub.power, trackHandl: pub.handling, trackAccel: pub.accel,
 fuelConsumption: pub.fuelCons, tyreWear: pub.tyreWear, overtaking: pub.overtaking, gripLevel: pub.grip, avgSpeed: pub.avgSpeed, lapDistance: pub.lapKm, __fromPub: true };
 }
 function resolveRaceTrack(track, raceTrackName) {
 const want = trackKeyOf(raceTrackName);
 if (!want) return track;
 if (track && trackKeyOf(track.trackName) === want) {
 // Same track: fill fields the capture lacked from the published specs.
 const pub = trackFromPub(want);
 if (pub) Object.keys(pub).forEach((k) => { if (k !== '__fromPub' && (track[k] == null || track[k] === '')) track[k] = pub[k]; });
 return track;
 }
 const pub = trackFromPub(want);
 if (track) logError(`[GPRO] captured track profile is ${track.trackName}, this race is ${raceTrackName} - using ${pub ? 'its published specs' : 'no track data'}`);
 return pub || null;
 }

 function analyzeCar(carData, domData, trackData, driver, ctr, league) {
 if (!carData) return null;
 const leagueTargets = getLeagueCarTargets(league);
 const leagueResetsCar = !!(typeof GPRO_DATA !== 'undefined' && GPRO_DATA.leagues && GPRO_DATA.leagues[league] && GPRO_DATA.leagues[league].resetsEachSeason);
 const cash = parseInt(carData.cash) || 0;
 const laps = trackData ? parseInt(trackData.laps) || 0 : 0;
 const trackWearStr = trackData ? (trackData.tyreWear || 'Medium') : 'Medium';
 const trackName = trackData ? (trackData.name || trackData.trackName || '') : '';
 // Per-track wear data is PRIMARY here, driving the real-money recommendations below.
 // NOTE: a numeric check at Montreal found it runs ~25-30% higher than our our calibrated model
 // calibration - own calibration is attached as `ownTotalRaceWear` for visibility.
 const gappWear = lookupGappTrack(trackName, 'wearData');
 const levelFactors = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.gapp) ? GPRO_DATA.gapp.levelFactors : null;
 const driverFactor = calcDriverWearFactor(driver);
 const ctrValueCar = ctr || 0;

 const parts = PART_NAMES.map((name, i) => {
 const lvl = parseInt(carData[PART_LVL_KEYS[i]]) || 0;
 const wear = parseInt(carData[PART_WEAR_KEYS[i]]) || 0;
 const remaining = 100 - wear;
 const target = leagueTargets.parts[name] || 6;
 const priority = UPGRADE_PRIORITY[name] || 99;

 const ownTotalRaceWear = laps > 0 ? ownPartRaceWear(name, driverFactor, ctrValueCar) : 0;
 const gappRaceWear = gappPartRaceWear(gappWear, levelFactors, i, lvl, ctrValueCar, driverFactor);
 const totalRaceWear = gappRaceWear !== null ? gappRaceWear : ownTotalRaceWear;
 const endWear = Math.min(100, wear + totalRaceWear);

 // Parse all options from DOM
 let opts = [];
 if (domData && domData.parts) {
 const domPart = domData.parts.find(p => p.name === name);
 if (domPart) opts = domPart.opts;
 }
 if (opts.length === 0 && carData[PART_OPT_KEYS[i]]) {
 opts = (carData[PART_OPT_KEYS[i]] || []).map(o => ({
 text: o.text || '', value: parseInt(o.value?.value || o.value) || 0,
 cost: parseInt(o.value?.cost || o.cost) || 0, wear: o.value?.newWear || null,
 newLvl: parseInt(o.value?.value || o.value) || 0,
 isDowngrade: (o.text || '').toLowerCase().includes('downgrade'),
 isReplace: (o.text || '').toLowerCase().includes('replace'),
 isUpgrade: parseInt(o.value?.value || o.value) > lvl,
 })).filter(o => o.value !== 0);
 }
 opts.forEach(o => { o.isUpgrade = o.newLvl > lvl; o.isSameLevel = o.newLvl === lvl; o.isLowerLevel = o.newLvl < lvl; });

 const isFast = FAST_WEAR.includes(name);
 const alertPct = isFast ? FAST_ALERT : SLOW_ALERT;

 // Non-linear performance loss (from Elite spreadsheet models)
 // wear < 30 → 0, < 50 → (wear-30)*0.5, < 70 → 10+(wear-50)*1.0, < 85 → 30+(wear-70)*1.5, ≥ 85 → 52.5+(wear-85)*2.0
 const perfLoss = wear < 30 ? 0 : wear < 50 ? (wear - 30) * 0.5 : wear < 70 ? 10 + (wear - 50) * 1.0 : wear < 85 ? 30 + (wear - 70) * 1.5 : 52.5 + (wear - 85) * 2.0;
 // Exponential failure risk
 const failRisk = wear < 60 ? 0 : wear < 70 ? 5 : wear < 80 ? 15 : wear < 90 ? 40 : wear < 95 ? 75 : 95;

 return { name, idx: i, lvl, wear, remaining, endWear, totalRaceWear, gappRaceWear, ownTotalRaceWear, opts, isFast, alertPct, target, priority,
 critical: remaining <= CRITICAL_WEAR, flagged: remaining <= alertPct,
 belowTarget: lvl < target, atTarget: lvl >= target,
 willFail: laps > 0 && endWear >= FAIL_LINE(), atRisk: laps > 0 && endWear >= 85,
 perfLoss: Math.round(perfLoss * 10) / 10, failRisk };
 });

 let runCash = cash;
 const recs = [];

  // Real bug fixed 2026-07-27: within a tier, static `priority` is the sole tie-breaker (the old
  // willFail/critical/flagged chaining let a low-wear part starve a more important Engine). But
  // priority-only over-corrected: a part already at ~0% remaining wear (essentially failed before
  // the race) must always be funded first, before static importance. So an ultra-urgent carve-out
  // (remaining <= ULTRA_URGENT_WEAR) wins regardless; below that extreme, priority still governs.
  const ULTRA_URGENT_WEAR = 5; // remaining % - essentially already fully worn, not just "will wear out later"
  const tierOf = (p) => (p.remaining <= ULTRA_URGENT_WEAR ? 0 : 1);
  // Explicit user rule (restated 2026-10-24 with a screenshot where nothing would break yet the
  // advisor still recommended upgrades): "upgrade/downgrade etc should only ever be recommended if a
  // part will break during the next race." Only parts projected to FAIL this race get a
  // budget-consuming recommendation. Low-remaining / critically-worn / below-league-target parts
  // that still finish the race are a watch-list note (infoOnly), never a spend - the previous
  // version still recommended UPGRADE/REPLACE for "critical"/"flagged" parts that would survive.
  const actionable = parts.filter(p => p.willFail)
  .sort((a, b) => {
  const ta = tierOf(a), tb = tierOf(b);
  if (ta !== tb) return ta - tb;
  return a.priority - b.priority;
  });
  const infoOnly = parts.filter(p => !p.willFail && (p.belowTarget || p.critical || p.flagged || p.atRisk))
  .sort((a, b) => a.priority - b.priority);

 // A league may carry a recommended MAX part level (Rookie: L4, user-provided 2026-10-24 - the car
 // resets each season, so spending beyond it is wasted). Upgrades past it are never recommended;
 // a failing part at the max gets a same-level replace instead.
 const maxPartLevel = leagueTargets.maxLevel || 9;
 actionable.forEach(p => {
 // All affordable upgrades (higher level, within the league max), cheapest first
 const upgrades = p.opts.filter(o => o.isUpgrade && o.newLvl <= maxPartLevel && o.cost <= runCash)
 .sort((a, b) => (a.cost || 0) - (b.cost || 0));

 // Same-level replacements (cheaper, resets wear)
 const replacements = p.opts.filter(o => o.isSameLevel && !o.isDowngrade && o.cost <= runCash)
 .sort((a, b) => (a.cost || 0) - (b.cost || 0));

 // Downgrades: free or cheap, lower level but get wear down
 // (free downgrades only - the general sorted list was never consumed)
 // Free downgrades (these cost $0)
 const freeDowngrades = p.opts.filter(o => o.isDowngrade && o.cost === 0)
 .sort((a, b) => (b.newLvl || 0) - (a.newLvl || 0));

 // Find best free downgrade that survives the race
 const surviveDowngrades = freeDowngrades.filter(o => {
 if (!o.wear && o.wear !== 0) return true; // unknown wear, assume OK
 let projectedRaceWear;
 if (gappWear && levelFactors) {
 const dgLvl = Math.min(9, Math.max(1, o.newLvl || 1));
 projectedRaceWear = gappWear.values[p.idx] * Math.pow(levelFactors[dgLvl - 1], ctrValueCar) * driverFactor;
 } else {
 projectedRaceWear = laps > 0 ? ownPartRaceWear(p.name, driverFactor, ctrValueCar) : 0;
 }
 const raceEndWear = o.wear + projectedRaceWear;
 return raceEndWear < 95;
 });

 // === DECISION LOGIC ===
 if (p.willFail) {
 // Part WILL FAIL this race — must fix.
 // Pick whichever of the cheapest upgrade or cheapest same-level replace costs less, BUT: when
 // the league resets the car each season (Rookie), a same-level replace is only preferred over an
 // upgrade if the part is ALREADY at or above the league target — at level 1 (below target), the
 // upgrade gives real performance THIS race that outweighs the cost savings of replace. The old
 // logic used leagueResetsCar as a blanket reason to always prefer replace (cheaper), which meant
 // a L1 Engine was replaced with another L1 instead of upgrading to L2 — wasting the chance to
 // gain real performance when you're far below the ceiling.
 const bestUpgrade = upgrades[0] || null;
 const bestReplace = replacements[0] || null;
 const atOrAboveTarget = p.lvl >= p.target;
 const useReplace = bestReplace && (!bestUpgrade || (leagueResetsCar && atOrAboveTarget && bestReplace.cost <= bestUpgrade.cost));
 if (useReplace) {
 const cost = bestReplace.cost || 0;
 runCash -= cost;
 recs.push({ part: p, verdict: 'REPLACE',
 detail: `FAIL at ~${Math.round(p.endWear)}%! Replace L${p.lvl} — $${cost.toLocaleString()} (resets wear, cheaper than upgrading)`,
 cost, newLvl: bestReplace.newLvl, newWear: bestReplace.wear, remainingCash: runCash, color: '#ef4444' });
 } else if (bestUpgrade) {
 const cost = bestUpgrade.cost || 0;
 runCash -= cost;
 recs.push({ part: p, verdict: 'UPGRADE',
 detail: `FAIL at ~${Math.round(p.endWear)}%! Upgrade to L${bestUpgrade.newLvl} — $${cost.toLocaleString()} (resets wear)`,
 cost, newLvl: bestUpgrade.newLvl, newWear: bestUpgrade.wear, remainingCash: runCash, color: '#ef4444' });
 } else if (surviveDowngrades.length > 0) {
 const best = surviveDowngrades[0];
 recs.push({ part: p, verdict: 'DOWNGRADE',
 detail: `FAIL at ~${Math.round(p.endWear)}%! FREE downgrade to L${best.newLvl} (Wear: ${best.wear ?? '?'}%) — survives race`,
 cost: 0, newLvl: best.newLvl, newWear: best.wear, remainingCash: runCash, color: '#f59e0b' });
 } else if (freeDowngrades.length > 0) {
 const best = freeDowngrades[0];
 recs.push({ part: p, verdict: 'DOWNGRADE',
 detail: `FAIL at ~${Math.round(p.endWear)}%! FREE downgrade to L${best.newLvl} (Wear: ${best.wear ?? '?'}%) — best available option`,
 cost: 0, newLvl: best.newLvl, newWear: best.wear, remainingCash: runCash, color: '#f59e0b' });
 } else {
 // Nothing affordable at any level, including a same-level wear-reset. Rather than a bare
 // "no affordable option" (which tells the user nothing they can act on), show what the
 // cheapest real fix would actually cost so they know the size of the gap, and be explicit
 // about the consequence (part failure mid-race is a DNF/retirement risk, not just a stat).
 const cheapestOverall = p.opts.filter(o => (o.isUpgrade || o.isSameLevel) && o.cost > 0)
 .sort((a, b) => (a.cost || 0) - (b.cost || 0))[0];
 const gapNote = cheapestOverall
 ? ` Cheapest real fix (L${cheapestOverall.newLvl}) costs $${cheapestOverall.cost.toLocaleString()} - $${(cheapestOverall.cost - runCash).toLocaleString()} short of your $${runCash.toLocaleString()} budget.`
 : ` No fix option was readable from this page at all.`;
 recs.push({ part: p, verdict: 'CRITICAL',
 detail: `FAIL at ~${Math.round(p.endWear)}%! This part is projected to break mid-race (real DNF/retirement risk), not just lose performance.${gapNote} Consider: sell/downgrade a lower-priority part instead to free up cash, or accept the failure risk this race and prioritize fixing it before the next.`,
 cost: 0, remainingCash: runCash, color: '#ef4444' });
 }
 }
 });

 // PHA-alignment note on upgrade/replace recs - ported from PartUpgradeAdvisorService
 // (): only added when the specific level change already being recommended
 // would flip the car from not-PHA-similar to PHA-similar against this track, never a generic
 // claim. Uses D.phaContrib (same GAPP-verified table as the Car Advisor's reference table).
 const trackPhaForAlign = trackData && (trackData.trackPower || trackData.trackHandl || trackData.trackAccel)
 ? { power: parseInt(trackData.trackPower) || 0, handling: parseInt(trackData.trackHandl) || 0, accel: parseInt(trackData.trackAccel) || 0 }
 : null;
 const carPhaForAlign = { power: parseInt(carData.carPower) || 0, handling: parseInt(carData.carHandl) || 0, accel: parseInt(carData.carAccel) || 0 };
 if (trackPhaForAlign) {
 recs.forEach(r => {
 if (r.verdict !== 'UPGRADE') return;
 const alignment = calcPartUpgradeAlignment(trackPhaForAlign, carPhaForAlign, r.part.name, r.part.lvl);
 if (alignment) r.phaAlignment = alignment.rationale;
 });
 }

 const sortOrder = { CRITICAL: 0, UPGRADE: 1, REPLACE: 2, DOWNGRADE: 3 };
 recs.sort((a, b) => (sortOrder[a.verdict] || 99) - (sortOrder[b.verdict] || 99));

 // Cost-efficiency ranking: for parts that need upgrading, rank by PHA impact per dollar
 const upgradeRecs = recs.filter(r => r.verdict === 'UPGRADE' && r.cost > 0);
 upgradeRecs.forEach(r => {
 r.phaImpact = calcUpgradePhaImpact(r.part.name);
 r.costEfficiency = r.cost > 0 ? (r.phaImpact / (r.cost / 1000000)).toFixed(2) : '0';
 });

 // League-specific upgrade strategy notes
 const leagueUpgradeNotes = [];
 if (league === 'Amateur') {
 leagueUpgradeNotes.push('Amateur: focus on Engine/Gearbox first (highest PHA power impact per dollar)');
 leagueUpgradeNotes.push('Save cash for L5+ Engine/Gearbox upgrades - biggest performance leap in Amateur');
 } else if (league === 'Rookie') {
 leagueUpgradeNotes.push('Rookie: prioritize wear-critical parts (Brakes, Suspension) to avoid race failures');
 }

  return { parts, recs, infoOnly, cash, projectedCash: runCash, trackWear: trackWearStr, laps, league: league || 'Amateur', leagueNotes: leagueTargets.notes || '', upgradePhaEfficiency: upgradeRecs, leagueUpgradeNotes };
 }

  // ============================================================
  // PHA BARS
  // ============================================================
  // Rank-based PHA match: 'perfect' = car and track agree on the full Power/Handling/Accel
  // priority order, 'top' = they agree on which matters most, 'none' = no alignment. Uses
  // competition ranking (ties share a rank, e.g. 1,1,3) because the old Array.sort()-based
  // ranking was wrong on ties - equal values got an arbitrary order, so 'perfect' could misfire
  // on e.g. a fresh 6/6/6 car. A tied #1 on either side can only ever be 'perfect', never 'top'.
  function calcPhaMatch(carData, trackPha) {
 if (!carData || !trackPha) return null;
 const competitionRank = (vals) => {
 const entries = Object.entries(vals);
 const ranks = {};
 entries.forEach(([attr, v]) => {
 ranks[attr] = 1 + entries.filter(([, v2]) => v2 > v).length;
 });
 return ranks;
 };
 const attrsAtRank = (ranks, r) => Object.keys(ranks).filter(a => ranks[a] === r).sort();
 const car = { power: parseInt(carData.carPower) || 0, handling: parseInt(carData.carHandl) || 0, accel: parseInt(carData.carAccel) || 0 };
 const trk = { power: trackPha.power || 0, handling: trackPha.handling || 0, accel: trackPha.accel || 0 };
 const carRanks = competitionRank(car);
 const trackRanks = competitionRank(trk);
 const perfect = Object.keys(trk).every(attr => carRanks[attr] === trackRanks[attr]);
 const trackTop = attrsAtRank(trackRanks, 1);
 const carTop = attrsAtRank(carRanks, 1);
 const top = !perfect && trackTop.length === 1 && trackTop[0] === carTop[0] && carTop.length === 1;
 return { level: perfect ? 'perfect' : top ? 'top' : 'none', carRanks, trackRanks };
 }

 // "PHA-similar" - a stricter, distinct check from calcPhaMatch's perfect/top/none tiers, ported
 // from PhaMatchService's own definition (): true only when BOTH car and track
 // have a fully distinct (no-tie) P/H/A ordering AND their top-2 attributes coincide in order
 // (with 3 attributes, a matching top-2 forces the third to match too). A tied ordering on either
 // side is never similar - there's no exploitable ranking to align to.
 function calcPhaSimilar(carPha, trackPha) {
 if (!carPha || !trackPha) return false;
 const order = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]);
 const hasTies = (sorted) => sorted.some((e, i) => i > 0 && e[1] === sorted[i - 1][1]);
 const carSorted = order(carPha), trackSorted = order(trackPha);
 if (hasTies(carSorted) || hasTies(trackSorted)) return false;
 return carSorted[0][0] === trackSorted[0][0] && carSorted[1][0] === trackSorted[1][0];
 }

 // Hypothetical car PHA after changing one part by `delta` levels, using D.phaContrib (GAPP-
 // verified power/handling/accel-per-level table, see the reference table on the Car Advisor
 // page). Ported from PartUpgradeAdvisorService::carAfterSwap() ().
 function carAfterPartSwap(carPha, part, delta) {
 const c = (D.phaContrib && D.phaContrib[part]) || { power: 0, handling: 0, accel: 0 };
 return {
 power: (carPha.power || 0) + c.power * delta,
 handling: (carPha.handling || 0) + c.handling * delta,
 accel: (carPha.accel || 0) + c.accel * delta,
 };
 }

 // Suggests a +/-1 level swap for a part already flagged for replacement, ONLY when that specific
 // shift would flip the car from not-PHA-similar to PHA-similar against this track - matches
 // PartUpgradeAdvisorService::bestOption() exactly (): if the car already
 // aligns, or no single-step swap helps, returns null rather than a claim we can't back up.
 function calcPartUpgradeAlignment(trackPha, carPha, part, currentLevel) {
 if (!trackPha || !carPha || calcPhaSimilar(carPha, trackPha)) return null;
 for (const delta of [-1, 1]) {
 const targetLevel = currentLevel + delta;
 if (targetLevel < 1 || targetLevel > 9) continue;
 const shiftedCar = carAfterPartSwap(carPha, part, delta);
 if (calcPhaSimilar(shiftedCar, trackPha)) {
 const c = (D.phaContrib && D.phaContrib[part]) || { power: 0, handling: 0, accel: 0 };
 const strongest = Object.entries(c).sort((a, b) => b[1] - a[1])[0][0];
 const strongestLabel = strongest === 'power' ? 'Power' : strongest === 'handling' ? 'Handling' : 'Acceleration';
 return { suggestedLevel: targetLevel, delta, rationale: `Replacing with a ${delta > 0 ? 'higher' : 'lower'}-level ${part} realigns your car - ${part} leans into ${strongestLabel}.` };
 }
 }
 return null;
 }

 // "Push or hold?" checklist - turns several independent signals into one read for how much CTR
 // risk to carry this race. Modeled on our Push/hold checklist ():
 // more signals in your favour -> more risk is justified; a full sweep is a green light. Signals
 // that can't be evaluated (missing data) are omitted, not counted against you.
 function calcPushOrHoldSignal(carData, track, trackPha, tyreResult, wearParts) {
 const signals = [];
 const phaMatch = calcPhaMatch(carData, trackPha);
 if (phaMatch) {
 signals.push({ label: 'Car/track PHA match', met: phaMatch.level !== 'none', detail: phaMatch.level === 'perfect' ? 'Perfect match' : phaMatch.level === 'top' ? 'Top attribute matches' : 'No alignment' });
 }
 if (tyreResult && tyreResult.source) {
 signals.push({ label: 'Tyre strategy confidence', met: tyreResult.source === 'gapp' || tyreResult.source === 'calibrated', detail: tyreResult.source === 'gapp' ? 'Per-track formula' : tyreResult.source === 'calibrated' ? 'Calibrated cross-check' : 'Generic fallback only' });
 }
 if (Array.isArray(wearParts) && wearParts.length) {
 const worst = Math.max(...wearParts.map(p => p.endWear));
 signals.push({ label: 'Car wear headroom', met: worst < 90, detail: `Worst part ends race at ${worst}%` });
 }
 if (!signals.length) return null;
 const metCount = signals.filter(s => s.met).length;
 const verdict = metCount === signals.length ? 'Green light - all signals favour pushing.'
 : metCount === 0 ? 'Hold back - no signals favour a push this weekend.'
 : `${metCount}/${signals.length} signals favour pushing - moderate risk is reasonable.`;
 return { signals, metCount, total: signals.length, verdict };
 }

 // ============================================================
 // RENDER: QUALIFY
 // ============================================================
 function renderQualify(practice, track, driver, supplier, isQ2, carData, staffTd) {
 const weather = extractWeather(practice);
  const analyze = analyzeWeather(weather, parseInt(track && track.laps) || 0, estimateLapsPerWeatherPeriod(track));
 const car = carData || (practice ? { lvlEngine: practice.lvlEngine, lvlSusp: practice.lvlSusp } : null);
 const ctr = getCtr();
 const tyre = calcTyreStrategySmart(track, null, weather, car, driver, supplier, ctr, staffTd, null);

 let h = mkStaleBanner(practice, track, driver, carData);

 // Q1/Q2 session-wet detection runs BEFORE the Decision Board so the Weather verdict, tyre rec,
 // car setup and risk all use the SAME live widget state (not the race-start forecast).
 // Clear stale manual overrides from previous races so DOM scrape can auto-detect current weather.
 GM_setValue('gpro_q1_wet_manual', '0');
 GM_setValue('gpro_q2_wet_manual', '0');
 const qDomTemps = scrapeSessionTempsFromDOM();
 const autoQ1Wet = qDomTemps && qDomTemps.q1Rain !== null ? qDomTemps.q1Rain : !!(analyze && analyze.segs[0].rainLikely);
 const autoQ2Wet = qDomTemps && qDomTemps.q2Rain !== null ? qDomTemps.q2Rain : !!(analyze && analyze.segs[0].rainLikely);
 const q1WetQ = resolveSessionWet('gpro_q1_wet', autoQ1Wet);
 const q2WetQ = resolveSessionWet('gpro_q2_wet', autoQ2Wet);
 // Apply the DOM race-start wet (Q2/Race box = q2Rain, the same ground-truth source as Race Setup)
 // to the race profile that drives the Q2 "First Stint Fuel" recommendation. Using the shared
 // resolveRaceStartProfile helper guarantees Q2 and Race Setup produce the SAME wet-start phases
 // and therefore the same recommended start fuel (they previously used different wet-state sources).
 if (qDomTemps && qDomTemps.q2Rain !== null && analyze) {
 const r = resolveRaceStartProfile(weather, parseInt(track && track.laps) || 0, plannedStartWet(qDomTemps.q2Rain, analyze.segs[0].rainMax, (track || {}).trackName), analyze);
 logDebug(`[GPRO][Qualify] race profile resolved: type=${r.analyze.raceProfile.type}, phases=${r.phases.length}`);
 }
 logDebug(`[GPRO][Qualify] q2Rain=${qDomTemps ? qDomTemps.q2Rain : 'n/a'}, q2WetQ=${q2WetQ}`);
 const thisSessionWet = isQ2 ? q2WetQ : q1WetQ;
 const thisSessionLabel = isQ2 ? 'Q2' : 'Q1';
 // Session-aware tyre recommendation (shared by the Decision Board tile and the section below).
 // Reactive to THIS session's wet state, independent of the base strategy's own finalRec.
 const sessionTyreRec = thisSessionWet ? 'Rain' : (tyre && tyre.bestDry ? tyre.bestDry.name : (tyre ? tyre.finalRec : '—'));
 const sessionTyreReason = thisSessionWet
 ? `${thisSessionLabel} is wet (weather widget) - Rain tyres mandatory`
 : `${thisSessionLabel} is dry (weather widget) - fastest dry compound (${sessionTyreRec})`;

 h += mkDecisionBoard([
 // Weather verdict reflects THIS session's widget wet state (e.g. Monza Q1/Q2 show Rain even
 // though the race-start forecast is dry). Uses the DOM widget, not analyze.commitRain (race start).
 { id: 'gpro-sec-weather', label: 'Weather', verdict: thisSessionWet ? 'RAIN' : 'DRY', tone: thisSessionWet ? 'bad' : 'good' },
 tyre ? { id: 'gpro-sec-tyre-rec', label: 'Tyre', verdict: sessionTyreRec, tone: thisSessionWet ? 'bad' : (tyre.source === 'gapp' ? 'good' : tyre.source === 'calibrated' ? 'warn' : 'info') } : null,
 { id: 'gpro-sec-setup', label: 'Setup', verdict: 'view', tone: 'info' },
 ]);

 // Weather
 h += mkWeatherForecastSection(analyze, { id: 'gpro-sec-weather' });

  h += `<div style="${ST.section}"><div style="${ST.sectionTitle}">Session Weather (auto-detected, override below)</div>`;
  h += `<div style="display:flex;gap:12px;align-items:center;font-size:11px;">`;
  // Only show the weather dropdown for the current session
  if (!isQ2) h += `<span style="color:#d1d5db;">Q1: <select id="gpro-q1-weather-q" style="font-size:10px;background:#1f2937;color:#f9fafb;border:1px solid #374151;border-radius:3px;"><option value="0"${!q1WetQ ? ' selected' : ''}>☀️ Dry</option><option value="1"${q1WetQ ? ' selected' : ''}>🌧️ Wet</option></select></span>`;
  if (isQ2) h += `<span style="color:#d1d5db;">Q2: <select id="gpro-q2-weather-q" style="font-size:10px;background:#1f2937;color:#f9fafb;border:1px solid #374151;border-radius:3px;"><option value="0"${!q2WetQ ? ' selected' : ''}>☀️ Dry</option><option value="1"${q2WetQ ? ' selected' : ''}>🌧️ Wet</option></select></span>`;
  h += `</div></div>`;

 // Car Setup for this session - Q1 page uses Q1 temp/weather, Q2 page uses Q2 temp/weather (was
 // always showing Q1's numbers/label on the Q2 page regardless of `isQ2`).
 let q1Temp = 25, q2Temp = 25;
 const domTemps = qDomTemps;
 if (weather) {
 // No API field exists for the game's "Practice/Qualify 1" / "Qualify 2/Race start" temp boxes,
 // only the 4 race-forecast segments (raceQ1..raceQ4). Prefer the DOM scrape (matches GAPP's own
 // approach exactly) and fall back to approximating from segment 1's low/high range.
 q1Temp = (domTemps && domTemps.q1 !== null) ? domTemps.q1 : (parseFloat(weather.raceQ1TempLow) || 25);
 q2Temp = (domTemps && domTemps.q2 !== null) ? domTemps.q2 : (parseFloat(weather.raceQ1TempHigh) || 25);
 } else if (track) {
 q1Temp = q2Temp = parseFloat(track.trackTemp || track.temperature) || 25;
 }
 const sessionTemp = isQ2 ? q2Temp : q1Temp;
 const sessionWet = isQ2 ? q2WetQ : q1WetQ;
 const sessionLabel = isQ2 ? 'Q2' : 'Q1';
 let planRiskIdx = null, planQ2Fuel = null; // collected for the autopilot plan published below
 const trackPower = parseInt(track && (track.trackPower || track.power)) || MONTREAL_POWER;
 const qualTrackName = (practice||{}).trackName || (track||{}).trackName || '';
 const setup = calcCarSetupSmart(sessionTemp, sessionTemp, sessionTemp, sessionWet, false, false, trackPower, qualTrackName, driver, car);
 if (setup) {
 let setupHtml = `<div data-setup-table style="overflow-x:auto;">` +
 mkSetupTableInner(setup, [{ key: 'Q1', label: `${sessionLabel} (${sessionTemp.toFixed(0)}°C ${sessionWet ? '🌧️' : '☀️'})`, highlight: true }]) +
 `</div>`;
  setupHtml += `<div style="font-size:9px;color:#6b7280;margin-top:2px;">Setup source: ${setup.source === 'gapp' ? 'driver+car-aware (per-track)' : 'temperature-only (legacy)'}</div>`;
  setupHtml += wingSplitLabel(setup.Q1);
  setupHtml += mkHappyRangeLabel(driver);
  // Track evolution note (from Elite: Q2 ~0.6% faster from rubber)
  if (isQ2) {
  setupHtml += `<div style="font-size:9px;color:#10b981;margin-top:4px;padding:3px 6px;background:#1e293b;border-radius:3px;border-left:2px solid #10b981;">📊 Track evolution: Q2 runs ~0.6% faster from rubber build-up. Grip increases as more cars run — late Q2 laps benefit from this.</div>`;
  }
  setupHtml += `<div style="margin-top:6px;display:flex;gap:4px;flex-wrap:wrap;">`;
 setupHtml += `<button id="gpro-copy-q1" style="background:#3b82f6;color:#fff;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;font-size:10px;">📋 Copy ${sessionLabel} Setup</button>`;
 setupHtml += `</div>`;
  setupHtml += `<div style="font-size:9px;color:#6b7280;margin-top:4px;">Track-adjusted (P=${trackPower}). ${sessionWet ? 'Wet modifiers applied.' : 'Dry setup.'}</div>`;
  // Setup difficulty indicator (from Elite: tracks with extreme grip/overtaking are harder to set up)
  {
  const trackGrip = (practice && practice.grip) || (track && track.gripLevel) || '';
  const trackOA = (practice && practice.overtaking) || (track && track.overtakingDifficulty) || '';
  let difficulty = 'Normal';
  let diffColor = '#10b981';
  if (trackGrip === 'Very High' || trackOA === 'Very Hard' || trackOA === 'Hard') {
  difficulty = 'Hard';
  diffColor = '#ef4444';
  } else if (trackGrip === 'High' || trackOA === 'Hard') {
  difficulty = 'Medium';
  diffColor = '#f59e0b';
  } else if (trackGrip === 'Low' || trackOA === 'Easy') {
  difficulty = 'Easy';
  diffColor = '#3b82f6';
  }
  setupHtml += `<div style="font-size:9px;color:${diffColor};margin-top:2px;">⚡ Setup Difficulty: ${difficulty} ${difficulty === 'Hard' ? '— small setup errors cost more time' : difficulty === 'Easy' ? '— forgiving setup window' : ''}</div>`;
  }
  h += mkSection('Car Setup', setupHtml, 'gpro-sec-setup');
 }

 // Tyre - page-specific recommendation
 if (tyre) {
 // sessionTyreRec/sessionTyreReason are computed before the Decision Board and shared with the
 // board tile, so both always agree (was disconnected: board showed base finalRec, section showed
 // the session-aware one).
 h += `<div id="gpro-sec-tyre-rec" data-tyre-rec>${mkRec(`<strong>${sessionTyreRec}</strong><br><span style="font-size:10px;">${sessionTyreReason}</span>`, 'good')}${mkTyreSourceNote(tyre)}</div>`;
  // Q2's own form has a "First stint fuel" field (this is what starts the race) - surface it
  // directly instead of making the user cross-reference the tyre table below.
   if (isQ2) {
    const chosen = tyre.results.find(r => r.name === sessionTyreRec) || tyre.results[0];
   if (chosen) {
    // The RACE's chosen compound for the fuel recommendation must follow the RACE-start wet state
    // (analyze.commitRain, overridden from the DOM widget), NOT the Q2 qualifying wet that selected
    // `sessionTyreRec` for the display above. Recompute the tyre strategy with the race-start domRaceWet so
   // the compound + stop count match what Race Setup uses — this is what makes Q2 and Race agree.
   let tyreRace = tyre;
   let chosenRace = chosen;
   try {
   const raceWetForQ2 = !!(analyze && analyze.commitRain);
   tyreRace = calcTyreStrategySmart(track, null, weather, car, driver, supplier, ctr, staffTd, raceWetForQ2);
   if (tyreRace && tyreRace.results && tyreRace.results.length) {
   // Race is wet at start → start on Rain; else use the tyre strategy's recommended compound —
   // matching how Race Setup selects `chosenTyreResult` (finalRec, Rain fallback).
   chosenRace = tyreRace.results.find(r => r.name === tyreRace.finalRec) ||
   tyreRace.results.find(r => r.isRain) || tyreRace.results[0];
   }
   } catch (e) { logDebug('[GPRO][Q2Fuel] race-wet tyre recompute failed: ' + e.message); }
   const raceLaps = tyreRace.laps || tyre.laps;
   const raceFuelPerLap = parseFloat(tyreRace.fuelPerLap || tyre.fuelPerLap) || 2.4;
    // Phase-aware first-stint fuel via the SINGLE shared computeRaceFuelPlan (also used by Race Setup),
    // so Q2's "First Stint Fuel" recommendation is byte-for-byte the same as the Race Setup plan's
    // recommended start. For a wet-start race the first stint only covers the wet lap(s) at the wet
    // consumption rate, so recommending the dry even-split would overfill lap 1.
    // Computed BEFORE the boost pick so the boost laps anchor to the plan's REAL stop laps — the
    // same stopLapsHint anchoring Race Setup uses since v6.27.3; the old even-split guess could
    // pick different boost laps on this page than on Race Setup.
    let q2Plan = null;
    try {
    q2Plan = computeRaceFuelPlan(raceLaps, raceFuelPerLap, analyze.raceProfile, chosenRace.stops, null, null, chosenRace.lifeLaps, wetFuelRatio((track || {}).trackName), tyreRace && tyreRace.bestDry && tyreRace.bestDry.lifeLaps);
    } catch (e) { logDebug('[GPRO][Q2Fuel] phase-aware first stint failed: ' + e.message); }
    // Compute boost fuel for Q2 recommendation so it matches the Race Setup total
    let q2BoostPick = null;
    {
    const q2GappTrack = lookupGappTrack(qualTrackName, 'trackData');
    const q2DistanceKm = q2GappTrack ? q2GappTrack.values[8] : 300;
    const q2RiskRec = calcDriverStrategyRecommendation(driver, ctr, track, sessionWet, analyze ? analyze.maxRain : 0, q2DistanceKm);
    const q2BoostProf = TRACK_PROFILES[qualTrackName] || {};
    const q2BoostLapLen = q2GappTrack && raceLaps ? q2GappTrack.values[8] / raceLaps : null;
    const q2SessionWet = !!(analyze && analyze.commitRain);
    const q2RainAvg = analyze ? analyze.maxRain : 0;
    q2BoostPick = calcBoostLapSuggestion(raceLaps, chosenRace.stops, q2RiskRec ? q2RiskRec.overtaking : 'Normal', q2SessionWet, q2RainAvg, q2BoostProf.fuel, q2BoostLapLen, analyze && analyze.raceProfile, raceLaps, q2Plan ? q2Plan.stopLaps : null);
    }
    const q2FirstStint = (q2Plan && q2Plan.startRecommend) || chosen.fuelPerStint;
    // v6.27.4: fold the boost fuel of STINT 1 into the entered value, allocated physically —
    // the Race Setup F&T rows already give each stint the fuel of the boost laps inside it, and
    // stint 1 is the one the user types into Q2. The old even split (total boost / all stints)
    // made this rec drift from the Race plan by a liter or two.
    const q2BoostFuel = (q2BoostPick && q2BoostPick.extraFuel) || 0;
    const q2BoostLapsList = (q2BoostPick && q2BoostPick.laps) || [];
 // Per-boost-lap fuel is NOT rounded up (v6.28.2, S113 R5 Mexico City): ceil(4L/3 laps) = 2L each
 // put ~0.7L per boost lap of extra fuel in each fill (real: 1.33 L/boost lap, solved from the two
 // stints) and helped push the pit a lap past the plan. Only the stint total is rounded.
    const q2PerBoostLap = (q2BoostFuel > 0 && q2BoostLapsList.length) ? q2BoostFuel / q2BoostLapsList.length : 0;
    const q2FirstStopLap = (q2Plan && q2Plan.stopLaps && q2Plan.stopLaps.length) ? q2Plan.stopLaps[0] : null;
    const q2BoostInStint1 = (q2PerBoostLap && q2BoostLapsList.length)
    ? q2BoostLapsList.filter(l => l <= (q2FirstStopLap ? q2FirstStopLap : (chosenRace.lapsPerStint || raceLaps))).length
    : 0;
    const q2Stint1BoostL = Math.round(q2BoostInStint1 * q2PerBoostLap);
    const adjustedFuelPerStint = q2FirstStint + q2Stint1BoostL;
    planQ2Fuel = adjustedFuelPerStint;
    const boostNote = q2BoostInStint1 > 0 ? `<br><span style="font-size:9px;color:#f59e0b;">Includes ~${q2Stint1BoostL}L for the ⚡${q2BoostInStint1} boost lap${q2BoostInStint1 !== 1 ? 's' : ''} in stint 1 (boost laps ${q2BoostLapsList.join(', ')}, ~${q2BoostFuel}L total over the race)</span>` : '';
   // Show the full shared plan (stops + per-stint fuel) so Q2 matches Race Setup exactly, not just
   // the first-stint number in isolation.
   let q2PlanHtml = '';
   if (q2Plan && q2Plan.stopLaps) {
   const q2Stops = q2Plan.stops;
   q2PlanHtml = `<div style="font-size:9px;color:#9ca3af;margin-top:3px;">Plan: start ${q2FirstStint}L · ${q2Stops} stop${q2Stops !== 1 ? 's' : ''}`;
   for (let i = 1; i < q2Plan.stintFuels.length; i++) {
   q2PlanHtml += ` · ${q2Plan.stintFuels[i]}L @L${q2Plan.stopLaps[i - 1]}`;
   }
   q2PlanHtml += `</div>`;
   }
   // stopLaps are GPRO pit laps: stint 1 runs laps 1..stopLaps[0] inclusive (v6.27.7).
   const q2FirstLapEnd = (q2Plan && q2Plan.stopLaps && q2Plan.stopLaps[0]) ? q2Plan.stopLaps[0] : 0;
    const q2FirstLaps = q2FirstLapEnd > 0 ? q2FirstLapEnd : chosen.lapsPerStint;
    h += `<div data-first-stint-fuel>${mkRec(`<strong>First Stint Fuel: ${adjustedFuelPerStint}L</strong><br><span style="font-size:10px;">Enter this in Q2's "First stint fuel" field - covers ${q2FirstLaps} lap${q2FirstLaps !== 1 ? 's' : ''} on ${chosenRace.name || chosen.name} before the first planned pit${q2FirstLapEnd > 0 ? ' @L' + q2Plan.stopLaps[0] : ''}</span>${boostNote}${q2PlanHtml}`, 'good')}</div>`;
  }
  }
 // "Tyre Details" breakdown (fuel/lap, total fuel, wear factor, per-compound comparison table)
 // removed 2026-08-13 from Q1/Q2 (explicit user request: "I don't need to see this publicly...
 // probably better used internally by you") - the recommendation line above already gives the
 // actionable answer; this was the backend numbers behind it. Still fully computed in `tyre` and
 // used elsewhere (Race Setup, cross-checks) - only this page's display of it is gone.

 // Tyre strategy insights (from Elite tyre analysis)
 if (tyre.results && tyre.results.length > 0) {
 const best = tyre.results[0];
 const worst = tyre.results[tyre.results.length - 1];
 const timeDiff = worst.total - best.total;
 const stopDiff = worst.stops - best.stops;
 let tyreInsight = '';
 if (timeDiff < 5) {
 tyreInsight = 'All compounds are very close in total time — choose based on race risk tolerance.';
 } else if (timeDiff < 15) {
 tyreInsight = `Best compound saves ~${timeDiff.toFixed(1)}s over worst. Moderate advantage.`;
 } else {
 tyreInsight = `Best compound saves ~${timeDiff.toFixed(1)}s over worst. Significant advantage — stick with recommended.`;
 }
 if (stopDiff > 1) {
 tyreInsight += ` Fewer stops = less pit time but higher tyre wear risk.`;
 }
 h += `<div style="font-size:9px;color:#9ca3af;margin-top:4px;padding:4px 8px;background:#1e293b;border-radius:4px;">🏎 ${tyreInsight}</div>`;
 }

 // Rain tyre recommendation for Qualify
 if ((analyze && analyze.segs.some(s => s.rainLikely)) || q1WetQ || q2WetQ) {
 h += `<div style="margin-top:8px;padding:6px;background:#1e293b;border-radius:4px;font-size:10px;">`;
 h += `<div style="color:#60a5fa;font-weight:700;margin-bottom:4px;">🌧️ Rain Qualifying Plan:</div>`;
 // Q1 weather is from the widget/dropdown (q1WetQ), Q2 weather from the Q2/Race widget (q2WetQ).
 if (q1WetQ) {
 h += `<div style="color:#f59e0b;">Q1: Start on <strong>Rain tyres</strong> (weather widget)</div>`;
 h += `<div style="color:#d1d5db;">Practice laps: Use Hard or Medium to save Rain tyres</div>`;
 } else {
 h += `<div style="color:#10b981;">Q1: Dry conditions - use <strong>${tyre.finalRec}</strong></div>`;
 h += `<div style="color:#9ca3af;">Practice on Hard/Medium to test setup, qualify on ${tyre.finalRec}</div>`;
 }
 if (q2WetQ) {
 h += `<div style="color:#f59e0b;">Q2: Switch to <strong>Rain tyres</strong> (rain expected at race start)</div>`;
 }
  h += `</div>`;
  }
  }

  // Track-specific setup tips (from Elite track analysis)
  if (qualTrackName) {
  const prof = TRACK_PROFILES[qualTrackName] || {};
  const tips = [];
  if (prof.grip === 'Very High' || prof.grip === 'High') tips.push('High grip track — setup window is narrower. Be precise with adjustments.');
  if (prof.grip === 'Very Low' || prof.grip === 'Low') tips.push('Low grip track — setup is more forgiving. Small errors cost less time.');
  if (prof.overtaking === 'Very Hard' || prof.overtaking === 'Hard') tips.push('Hard overtaking — qualifying position is crucial. Push for a good Q2 time.');
  if (prof.overtaking === 'Easy') tips.push('Easy overtaking — qualifying less critical. Can afford to be strategic.');
  if (prof.tyre === 'Very High' || prof.tyre === 'High') tips.push('High tyre wear — race strategy matters more than qualifying pace.');
  if (prof.fuel === 'High' || prof.fuel === 'Very High') tips.push('High fuel consumption — fuel load affects handling. Test fuel-heavy setup in practice.');
  if (tips.length > 0) {
  let tipsHtml = `<div style="font-size:9px;color:#9ca3af;margin-top:6px;padding:4px 8px;background:#1e293b;border-radius:4px;">`;
  tipsHtml += `<div style="color:#60a5fa;font-weight:600;margin-bottom:2px;">📊 Track Tips:</div>`;
  tips.forEach(t => { tipsHtml += `<div style="color:#d1d5db;margin:1px 0;">• ${t}</div>`; });
  tipsHtml += `</div>`;
  h += tipsHtml;
   }
   }

  // === QUALIFYING RISK RECOMMENDATION ===
  // Recommends which option to pick in this Q1/Q2 page's own risk dropdown, based on THIS
  // SESSION's wet state (not the whole-race forecast - a dry Q1 in a rain-committed race is
  // still a dry qualifying session).
  {
  const gappTrackForRisk = lookupGappTrack(qualTrackName, 'trackData');
  const distanceKm = gappTrackForRisk ? gappTrackForRisk.values[8] : 300;
  const riskRec = calcDriverStrategyRecommendation(driver, ctr, track, sessionWet, analyze ? analyze.maxRain : 0, distanceKm);
  if (riskRec) {
  planRiskIdx = qualRiskIdx(riskRec);
  // Live page's select is `Risk` (read 2026-10-30); the API-spec names never matched the DOM.
  const riskSelect = document.querySelector('select[name="Risk"]');
  const currentVal = riskSelect ? riskSelect.options[riskSelect.selectedIndex].text : null;
  h += mkSection('Qualifying Risk', `<div data-risk-preview>${mkQualRiskInner(riskRec, sessionLabel, sessionWet, currentVal)}</div>`, 'gpro-sec-risk-preview');
  }
  }

  // Autopilot / "Fill this page's form": what this page would submit. Wet sessions run on Rain
  // with the wet setup. GPRO allows ONE dry compound per race (Q1 tyre help text) - the first dry
  // session locks it - so a dry session always fits the race strategy's best dry compound (Q2
  // picks it when a wet Q1 left it open, else the compound Q1 already locked). Q2's tyre is also
  // the race START tyre (the Q2 box is "Qualify 2 / Race start").
  {
  const sv = setup && setup.Q1;
  const fields = sv ? { FWing: sv['Front Wing'], RWing: sv['Rear Wing'], Engine: sv['Engine'], Brakes: sv['Brakes'], Gear: sv['Gearbox'], Suspension: sv['Suspension'] } : {};
  if (planRiskIdx != null) fields.Risk = planRiskIdx;
  let skip = !sv ? 'no setup could be computed (track/driver data missing)' : planRiskIdx == null ? 'no risk recommendation (driver data missing)' : null;
  if (!isQ2) {
  fields.TypeLap = 'Qualify';
  if (TYRE_CODES[sessionTyreRec]) fields.Tyres = TYRE_CODES[sessionTyreRec];
  else skip = skip || 'no tyre recommendation';
  } else {
  const raceDryCode = tyre && tyre.bestDry ? TYRE_CODES[tyre.bestDry.name] : null;
  fields.Tyres = thisSessionWet ? TYRE_CODES.Rain : { dry: raceDryCode || 0 };
  if (planQ2Fuel != null && planQ2Fuel >= 10 && planQ2Fuel <= TANK_MAX) fields.Fuel = planQ2Fuel;
  else skip = skip || 'no start-fuel recommendation';
  }
  // Already driven (GPRO lists the session's lap time): nothing to fill or drive. Without this the
  // pre-fill wrote a fresh start-fuel recommendation (128 L) into a Q2 that had been driven on 86 L.
  if (sessionLapDriven(document, isQ2 ? 2 : 1)) skip = `${sessionLabel} already driven`;
  const riskTxt = planRiskIdx != null ? QUAL_RISK_OPTIONS[planRiskIdx] : '?';
  // A Q1 on Rain gets a second GPRO screen ("you will have to specify now the dry tyre compound
  // ... for Qualify 2 and the Race", select DryTyres + Drive lap again; live 2026-10-30) - the lap
  // is only driven after it. meta.dryTyres answers it with the race strategy's best dry compound.
  const q1Dry = !isQ2 && tyre && tyre.bestDry ? TYRE_CODES[tyre.bestDry.name] : null;
  publishPlan(isQ2 ? 'q2' : 'q1', { form: 'formQual', submit: 'DriveLap', fields, skip, sig: planSig(fields), meta: q1Dry ? { dryTyres: q1Dry } : null, locked: sessionLapDriven(document, isQ2 ? 2 : 1),
  summary: `${sessionLabel} ${sv ? `FW${sv['Front Wing']} RW${sv['Rear Wing']} E${sv['Engine']} B${sv['Brakes']} G${sv['Gearbox']} S${sv['Suspension']}` : ''}, ${isQ2 ? (thisSessionWet ? 'Rain' : (tyre && tyre.bestDry ? tyre.bestDry.name : 'locked dry compound')) : sessionTyreRec}, "${riskTxt}"${isQ2 ? `, start fuel ${planQ2Fuel}L` : ''}` });
  }

  body(h);

  // Q1/Q2 weather dropdown handlers - recalculate in-place (no reload)
 setTimeout(() => {
 const q1wq = document.getElementById('gpro-q1-weather-q');
 const q2wq = document.getElementById('gpro-q2-weather-q');
 const updateSetupInPlace = () => {
 const q1w = document.getElementById('gpro-q1-weather-q');
 const q2w = document.getElementById('gpro-q2-weather-q');
 // Q1's dropdown isn't rendered on the Q2 page (see above) - don't let its absence there
 // silently overwrite the stored Q1 wet flag back to "dry, manually set" every time the Q2
 // dropdown changes.
 const newQ1Wet = q1w ? q1w.value === '1' : q1WetQ;
 const newQ2Wet = q2w ? q2w.value === '1' : q2WetQ;
 if (q1w) setSessionWetManual('gpro_q1_wet', newQ1Wet);
 setSessionWetManual('gpro_q2_wet', newQ2Wet);
 const curSessionTemp = isQ2 ? q2Temp : q1Temp;
 const curSessionWet = isQ2 ? newQ2Wet : newQ1Wet;
 const newSetup = calcCarSetupSmart(curSessionTemp, curSessionTemp, curSessionTemp, curSessionWet, false, false, trackPower, qualTrackName, driver, car);
 if (newSetup) {
 const setupTable = document.querySelector('[data-setup-table]');
 if (setupTable) {
 setupTable.innerHTML = mkSetupTableInner(newSetup, [{ key: 'Q1', label: `${sessionLabel} (${curSessionTemp.toFixed(0)}°C ${curSessionWet ? '🌧️' : '☀️'})`, highlight: true }]);
 }
 }
 // Update tyre recommendation
  const newTyreRec = calcTyreStrategySmart(track, null, weather, car, driver, supplier, 0, staffTd, null);
 const recEl = document.querySelector('[data-tyre-rec]');
 if (recEl && newTyreRec) {
 let tr = newTyreRec.finalRec;
 let trReason = newTyreRec.recReason;
 if (curSessionWet) { tr = 'Rain'; trReason = `${sessionLabel} is wet (weather widget) - Rain tyres mandatory`; }
 else if (newTyreRec.bestDry) { tr = newTyreRec.bestDry.name; trReason = `${sessionLabel} is dry (weather widget) - fastest dry compound (${newTyreRec.bestDry.name})`; }
 recEl.innerHTML = mkRec(`<strong>${tr}</strong><br><span style="font-size:10px;">${trReason}</span>`, 'good') + mkTyreSourceNote(newTyreRec);
 // Keep the Decision Board tyre tile in sync with the section above (it shares the same rec).
 const boardTyreTile = document.querySelector('[data-jump-to="gpro-sec-tyre-rec"]');
 if (boardTyreTile) {
 const verdictDiv = boardTyreTile.querySelector('div:nth-child(2)');
 if (verdictDiv) { verdictDiv.textContent = tr; verdictDiv.style.color = curSessionWet ? '#ef4444' : '#10b981'; }
 }
    // (Q2 First Stint Fuel is not touched here: it depends on the race-start weather, not this
    // qualifying dropdown - an older recompute here dropped its boost liters, v6.27.7.)
  }
  // Update qualifying risk recommendation (shared builder with the initial render; uses the
  // dropdown's NEW wet state so toggling Q1/Q2 weather re-derives the advice in place).
  const riskEl = document.querySelector('[data-risk-preview]');
  if (riskEl) {
  const gappTrack = lookupGappTrack(qualTrackName, 'trackData');
  const distKm = gappTrack ? gappTrack.values[8] : 300;
  const newRiskRec = calcDriverStrategyRecommendation(driver, ctr, track, curSessionWet, analyze ? analyze.maxRain : 0, distKm);
  if (newRiskRec) {
  const sel = document.querySelector('select[name="Risk"]');
  riskEl.innerHTML = mkQualRiskInner(newRiskRec, sessionLabel, curSessionWet, sel ? sel.options[sel.selectedIndex].text : null);
  }
  }
  };
  if (q1wq) q1wq.addEventListener('change', updateSetupInPlace);
  if (q2wq) q2wq.addEventListener('change', updateSetupInPlace);
 // Copy this session's setup button (Q1 page copies Q1, Q2 page copies Q2)
 wireCopyButton(document.getElementById('gpro-copy-q1'), () => {
 const curQ1Wet = GM_getValue('gpro_q1_wet', '0') === '1';
 const curQ2Wet = GM_getValue('gpro_q2_wet', '0') === '1';
 const curTemp = isQ2 ? q2Temp : q1Temp;
 const curWet = isQ2 ? curQ2Wet : curQ1Wet;
 const s = calcCarSetupSmart(curTemp, curTemp, curTemp, curWet, false, false, trackPower, qualTrackName, driver, car);
 return s ? `FW=${s.Q1['Front Wing']} RW=${s.Q1['Rear Wing']} E=${s.Q1['Engine']} B=${s.Q1['Brakes']} G=${s.Q1['Gearbox']} S=${s.Q1['Suspension']}` : '';
 }, `📋 Copy ${sessionLabel} Setup`);
 }, 100);
 }

 // ============================================================
 // RENDER: RACE SETUP
 // ============================================================
  function renderRaceSetup(practice, track, testing, driver, supplier, carData, staffTd, league) {
  const weather = extractWeather(practice);
  const totalLaps = track ? (parseInt(track.laps) || 0) : 0;
  const analyze = analyzeWeather(weather, totalLaps, estimateLapsPerWeatherPeriod(track));
  let rainWait = null;
  // Scrape DOM widget early — the tyre strategy needs the actual game rain state (from the
  // widget) rather than relying solely on the forecast. When the widget shows dry but the
  // forecast makes segment 1 more likely wet than dry, commitRain should follow the widget (dry).
  // Clear stale manual overrides from previous races so DOM scrape can auto-detect current weather.
  GM_setValue('gpro_q1_wet_manual', '0');
  GM_setValue('gpro_q2_wet_manual', '0');
 const earlyDomTemps = scrapeSessionTempsFromDOM();
 const wetStart = (earlyDomTemps && analyze) ? wetStartChoice(earlyDomTemps.q2Rain, analyze.segs[0].rainMax, (practice || {}).trackName || (track || {}).trackName) : null;
 const earlyRaceWet = earlyDomTemps && earlyDomTemps.q2Rain !== null ? (wetStart ? !wetStart.startDry : earlyDomTemps.q2Rain) : !!(analyze && analyze.commitRain);
 logDebug(`[GPRO][RaceSetup] DOM scrape: ${JSON.stringify(earlyDomTemps)}, earlyRaceWet=${earlyRaceWet}, forecast commitRain=${analyze ? analyze.commitRain : 'N/A'}`);
 // Override commitRain with the DOM widget's actual state when available — shared helper keeps this
 // IDENTICAL to what renderQualify's Q2 "First Stint Fuel" uses, so the two pages never drift.
 if (earlyDomTemps && earlyDomTemps.q2Rain !== null && analyze) {
 const r = resolveRaceStartProfile(weather, totalLaps, earlyRaceWet, analyze);
 logDebug(`[GPRO][RaceSetup] commitRain overridden to DOM: ${earlyDomTemps.q2Rain}; profile type=${r.analyze.raceProfile.type}, phases=${r.phases.length}`);
 }
 logDebug(`[GPRO][RaceSetup] resolved race profile: type=${analyze && analyze.raceProfile ? analyze.raceProfile.type : 'n/a'}`);
  // Early raceTemp computation — needed by unified strategy section before the full
  // DOM-temp block below. Uses same avg-of-8-values formula as the later authoritative copy.
  let raceTemp = 25;
  if (weather) {
  raceTemp = raceForecastAvgTemp(weather);
  } else if (track) {
  raceTemp = parseFloat(track.trackTemp || track.temperature) || 25;
  }
  // Use full car data from /UpdateCar for levels, wear, and PHA
 const car = carData || (practice ? { lvlEngine: practice.lvlEngine, lvlSusp: practice.lvlSusp } : null);
 // Auto-detect CTR from DOM (name="DriverRisk" on RaceSetup.asp) — user sets this in-game,
 // never enters it manually. Falls back to 0 if not on the page or not set yet.
 const domCtrEl = document.querySelector('input[name="DriverRisk"]');
 if (domCtrEl) { const v = parseInt(domCtrEl.value) || 0; setCtr(v); }
 const ctr = getCtr();
 const trackName = (practice||{}).trackName || (track||{}).trackName || '?';
 const wearParts = car ? calcPartsWear(car, driver, ctr, trackName) : null;
 const tyre = calcTyreStrategySmart(track, testing, weather, car, driver, supplier, ctr, staffTd, earlyRaceWet);
 // Fuel plan must match the tyre strategy actually recommended (stints/stops depend on which
 // compound is chosen) rather than an independently-computed generic fuel estimate - otherwise
 // Fuel Strategy and Tyre Details can show two different fuel/lap and total-fuel numbers for the
 // same race. GAPP's own tyre-stop formula already accounts for fuel load in its lost-time calc
 // (fuelPerLap/totalFuel/laps below all come straight from `tyre`), so derive the fuel plan from
 // the selected compound's stop count instead of a separate model.
  // The dry compound GPRO has already locked: RaceSetup's DryTyres select then offers that one dry
  // compound + Rain (S113 R11 Las Vegas after a Medium Q1: "Medium/Rain"). The plan must use it -
  // the advisor planned Soft there.
  const lockedDryName = (() => {
  const sel = document.querySelector('select[name="DryTyres"]');
  if (!sel) return null;
  const dry = Array.from(sel.options).map((o) => o.textContent.replace(/\s+/g, ' ').trim()).filter((t) => t && !/rain|select/i.test(t));
  return dry.length === 1 ? dry[0] : null;
  })();
  if (lockedDryName && tyre && tyre.results) {
  const lr = tyre.results.find((r) => r.name === lockedDryName);
  if (lr) {
  tyre.bestDry = lr;
  const fr = tyre.results.find((r) => r.name === tyre.finalRec);
  if (!fr || !fr.isRain) tyre.finalRec = lockedDryName;
  tyre.lockedDry = lockedDryName;
  }
  }
  let chosenTyreResult = tyre && tyre.results.find(r => r.name === tyre.finalRec);
  // Safety net: if the exact finalRec name isn't in results (e.g. Rain compound unavailable in
  // the data), fall back to the best dry result so fuel/stints still render rather than going null.
  if (!chosenTyreResult && tyre && tyre.results && tyre.results.length) {
  chosenTyreResult = tyre.results.find(r => r.isRain) || tyre.results[0];
  }
 // RaceSetup.asp's "Start fuel" field is READ-ONLY - it's whatever amount was actually typed into
 // Q2's "First stint fuel" field, not something chosen here. If that doesn't match an even split of
 // totalFuel/stints (it usually won't, since Q2 and Race Setup can compute their fuel plan from
 // slightly different tyre-calc inputs - e.g. Testing stint data only feeds the Race Setup call),
 // the rest of this plan must build around the REAL committed start fuel, not recompute a
 // hypothetical one - otherwise this section just shows a number that contradicts what's already
 // locked in on the car. Caveat: this even-split-of-the-remainder approach assumes a fully dry
 // race; a rain-affected race changes fuel/lap per compound mid-race and needs a real per-segment
 // gapp calc this doesn't attempt yet.
 const domFuelStartEl = document.querySelector('input[name="FuelStart"]');
 const domFuelStart = domFuelStartEl ? parseInt(domFuelStartEl.value) || null : null;
 // FuelStart is read-only on every visit, but before Q2 it still shows the PREVIOUS race's start
 // fuel (123 L from Mexico on the R6 page before Q2). It's this race's only once Q2 is driven,
 // which is when GPRO enables Confirm settings.
 const confirmBtn = document.querySelector('[name="btnConfirmSettings"]');
 const lockedStart = (confirmBtn && !confirmBtn.disabled && domFuelStart) ? domFuelStart : null;
   let fuel = (tyre && chosenTyreResult) ? (() => {
   const laps = tyre.laps;
   const totalFuel = tyre.totalFuel;
   const fuelPerLap = parseFloat(tyre.fuelPerLap);
   const tyreStops = chosenTyreResult.stops;
   // SINGLE shared fuel-plan source (also used by renderQualify's Q2 "First Stint Fuel") — phase-aware
   // wet/dry per stint and feasible (no non-start stint > TANK_MAX). Using computeRaceFuelPlan here
   // guarantees Q2 and Race Setup produce IDENTICAL stop laps, per-stint fuel and recommended start.
   const plan = computeRaceFuelPlan(laps, fuelPerLap, analyze.raceProfile, tyreStops, domFuelStart, lockedStart, chosenTyreResult.lifeLaps, wetFuelRatio(trackName), tyre.bestDry && tyre.bestDry.lifeLaps);
   const stops = plan.stops;
   const stints = plan.stints;
   const firstStint = plan.startRecommend;
   const stintFuels = plan.stintFuels;
   return { laps, fuelPerLap: tyre.fuelPerLap, totalFuel, stints, stops, fuelPerStint: Math.ceil(totalFuel / Math.max(1, stints)), stint1Fuel: firstStint, lockedStart: plan.lockedStart || null, stopLaps: plan.stopLaps, stintFuels, fuelNote: '', tyreStops, fromDomFuelStart: !!domFuelStart, committedFuel: plan.committedFuel };
   })() : null;

  // Fallback: if tyre strategy is unavailable (e.g. Rain compound has no valid strategy),
  // compute fuel directly from track data so the Quick Summary still shows fuel info.
  if (!fuel && track) {
  const laps = parseInt(track.laps) || 0;
  if (laps > 0) {
  const gappTrack = lookupGappTrack(track.trackName || track.name, 'trackData');
  const fuelPerLapDry = gappTrack ? gappTrack.values[6] * gappTrack.values[13] : 2.4;
  const analyzeFallback = analyzeWeather(weather, laps, estimateLapsPerWeatherPeriod(track));
  const rpFallback = analyzeFallback ? analyzeFallback.raceProfile : null;
  let totalFuelFb;
  if (rpFallback && rpFallback.type === 'mixed' && gappTrack) {
  const fuelPerLapWet = gappTrack.values[7] ? gappTrack.values[7] * gappTrack.values[13] : fuelPerLapDry * wetFuelRatio(null);
  totalFuelFb = calcMixedRaceFuel(rpFallback, laps, fuelPerLapDry, fuelPerLapWet).totalFuel;
  } else {
  totalFuelFb = Math.ceil(fuelPerLapDry * laps * 1.03);
  }
  fuel = { laps, fuelPerLap: fuelPerLapDry.toFixed(2), totalFuel: totalFuelFb, stints: 1, stops: 0, fuelPerStint: totalFuelFb, stopLaps: [], fuelNote: '', tyreStops: 0 };
  }
  }

  let h = mkStaleBanner(practice, track, testing, driver, carData);

  // Pre-compute driver risk + boost fuel BEFORE the fuel plan / Quick Summary so boost fuel
  // can be integrated into totalFuel and the Q2 "First Stint Fuel" recommendation.
  const gappTrackForRisk = lookupGappTrack((practice||{}).trackName || (track||{}).trackName, 'trackData');
  const distanceKm = gappTrackForRisk ? gappTrackForRisk.values[8] : (parseFloat((track||{}).raceDistance) || 300);
  const raceWetForRisk = !!(analyze && analyze.commitRain);
  const rainAvgForRisk = analyze ? analyze.maxRain : 0;
  const driverRiskRec = calcDriverStrategyRecommendation(driver, ctr, track, raceWetForRisk, rainAvgForRisk, distanceKm);
  // Pre-compute boost fuel so it can be folded into totalFuel / fuelPerStint
  let boostExtraFuel = 0;
  let boostLapsList = [];
  let boostNote = '';
  if (chosenTyreResult && tyre) {
  const boostTrackName = (practice||{}).trackName || (track||{}).trackName || '';
  const boostTrackProf = TRACK_PROFILES[boostTrackName] || {};
  const boostLapLen = gappTrackForRisk && tyre.laps ? gappTrackForRisk.values[8] / tyre.laps : null;
  const boostC = calcBoostLapSuggestion(tyre.laps, chosenTyreResult.stops, driverRiskRec.overtaking, raceWetForRisk, rainAvgForRisk, boostTrackProf.fuel, boostLapLen, analyze && analyze.raceProfile, tyre.laps, fuel && fuel.stopLaps && fuel.stopLaps.length ? fuel.stopLaps : null, fuel && fuel.lockedStart && fuel.stopLaps && fuel.stopLaps.length ? fuel.stopLaps[0] : 0);
  boostLapsList = boostC.laps;
  boostExtraFuel = boostC.extraFuel || 0;
  boostNote = boostC.note || '';
  }
   // Fold boost fuel into the fuel plan so totalFuel / fuelPerStint reflect it. stint1Fuel stays the
   // phase-aware RECOMMENDATION (never overwritten to the even split — that would undo the
   // wet-start fix by pushing the first-stint fuel back up to the dry average).
   if (fuel && boostExtraFuel > 0) {
   const oldTotal = fuel.totalFuel;
   fuel.totalFuel = oldTotal + boostExtraFuel;
   fuel.boostFuel = boostExtraFuel;
   // Recalculate per-stint fuel with the adjusted total
   if (fuel.stints > 1) {
   fuel.fuelPerStint = Math.ceil(fuel.totalFuel / fuel.stints);
   }
   }

  // Quick race readiness warnings — kept minimal per user request (v6.25.0): the detailed
  // fuel/stint/compound plan lives in the Fuel Strategy section below instead of duplicated here.
  {
  const warnItems = [];
  if (wearParts) {
  const failCount = wearParts.filter(p => p.willFail).length;
  if (failCount > 0) warnItems.push(`🔧 ${failCount} part${failCount !== 1 ? 's' : ''} will fail — swap before race`);
  }
  if (fuel && fuel.fuelNote) warnItems.push(`⛽ ${fuel.fuelNote}`);
  if (warnItems.length > 0) {
  h += `<div style="padding:6px 12px;background:#7f1d1d22;border:1px solid #7f1d1d66;border-radius:6px;margin-bottom:8px;font-size:10px;color:#f87171;">`;
  for (const w of warnItems) h += `<div>${w}</div>`;
  h += `</div>`;
  }
  }

  {
  if (fuel && fuel.stops > 0) {
  const dryCompound = (tyre && tyre.bestDry && tyre.bestDry.name) ? tyre.bestDry.name : (chosenTyreResult ? chosenTyreResult.name : '?');
  const phases = (analyze && analyze.raceProfile && analyze.raceProfile.phases) ? analyze.raceProfile.phases : null;
  const compoundForLap = (lap) => {
  if (!phases || phases.length === 0) return chosenTyreResult ? chosenTyreResult.name : '?';
  for (const p of phases) {
  if (lap >= p.startLap && lap <= p.endLap) return p.condition === 'wet' ? 'Rain' : dryCompound;
  }
  return chosenTyreResult ? chosenTyreResult.name : '?';
  };
    // Recommended start fuel = phase-aware need for the first stint (computeRaceFuelPlan always
    // supplies stintFuels for a fuel object with stops - the old per-stint rate fallback here was
    // unreachable and used a different margin, so it was removed in v6.27.7).
    const startFuelVal = fuel.stint1Fuel;
    const startComp = compoundForLap(1);
    const stopList = fuel.stopLaps || [];
 // v6.27.3: boost sets are now accounted for in the fills - each boosted lap burns extra fuel, so
 // the fill shown for a stint that contains boost laps must cover it. The boost-fuel estimate
 // itself is a rough heuristic (per-track coefficient undisclosed - see calcBoostLapSuggestion).
 const perBoostLap = (boostLapsList && boostLapsList.length && boostExtraFuel > 0) ? boostExtraFuel / boostLapsList.length : 0;
 // v6.27.3 weather contingency (S113 R1 Portimao lesson: forecast said rain to the flag, the race
 // actually dried from L43 and the plan gave no branch to switch back). If any wet-phase forecast
 // window averages <=55% rain probability, surface what to fit instead if it turns out dry.
 const wetContingency = (() => {
 if (!phases || !phases.length) return null;
 const segs = [];
 phases.forEach(p => { if (p.condition === 'wet') { for (let k = ((p.segStart != null ? p.segStart : 0)) + 1; k <= ((p.segEnd != null ? p.segEnd : 0)) + 1; k++) if (k >= 1 && k <= 4) segs.push(k); } });
 if (!segs.length) return null;
 const bands = [];
 segs.forEach(k => { const lo = parseFloat(weather['raceQ' + k + 'RainPLow']) || 0, hi = parseFloat(weather['raceQ' + k + 'RainPHigh']) || 0; bands.push({ k, lo, hi, avg: (lo + hi) / 2 }); });
 const minAvg = Math.min.apply(null, bands.map(b => b.avg));
 if (minAvg > 55) return null;
 const bandText = bands.map(b => `${b.lo}-${b.hi}%`).filter((v, i, a) => a.indexOf(v) === i).join(', ');
 return { bandText };
 })();
    const totalLapsV = fuel.laps || (parseInt(track && track.laps) || 0);
    // stopList holds GPRO pit laps: stint i runs from the lap after the previous pit up to and
    // including its own pit lap (the pit lap is driven on that stint's fuel).
    const stintStartOf = (i) => (i === 0 ? 1 : stopList[i - 1] + 1);
    const stintEndOf = (i) => (i < stopList.length ? stopList[i] : totalLapsV);
    const stintFuelOf = (i) => Math.min(fuel.stintFuels[i], TANK_MAX);
    let fsHtml = `<div style="${ST.section}"><div style="${ST.sectionTitle}">⛽ Fuel &amp; Tyre Strategy</div>`;
    fsHtml += `<div style="font-size:9px;color:#9ca3af;margin-bottom:4px;">Start fuel is entered in Q2's "First stint fuel" (read-only here); fill = the level each stop refills the tank TO (GPRO tops up what's left). @L = the lap you pit at the end of. Wet laps burn less fuel than dry (this track's own wet/dry ratio).${tyre && tyre.lockedDry ? ` Dry compound locked by GPRO: ${esc(tyre.lockedDry)}.` : ''}</div>`;
  // Tyre temp-fit advisory: whole-race avg temp vs the supplier's declared peak working temp
  // (surfaced on TyreSuppliers.asp). The ±3°C fit band is our own heuristic — GPRO exposes no
  // formula linking track temp to compound performance, so this is disclosed as such, never
  // treated as a game constant.
  if (supplier && supplier.peakTemperature != null && raceTemp > 0) {
  const peak = parseInt(supplier.peakTemperature) || 25;
  // Gap is derived from the SAME rounded temp that's printed - rounding the two independently
  // printed "28°C is 4°C below the 31°C peak" for Austin's 27.5°C race (S113 R3 screenshot).
  const shownTemp = Math.round(raceTemp);
  const diff = shownTemp - peak;
  const near = Math.abs(diff) <= 3;
  const fitColor = near ? VERDICT.good : VERDICT.warn;
  const fitText = near
  ? `race temp ${shownTemp}°C is within ~3°C of ${peak}°C peak — compounds should sit in their working range.`
  : diff < 0
  ? `race temp ${shownTemp}°C is ${-diff}°C below the ${peak}°C peak — cold track, soft compounds are harder to keep in their working window.`
  : `race temp ${shownTemp}°C is ${diff}°C above the ${peak}°C peak — hot track, risk of overheating/extra wear.`;
  fsHtml += `<div style="font-size:9px;color:${fitColor};margin-bottom:4px;">🌡️ Tyre temp fit (${supplier.name || 'supplier'}: ${peak}°C peak) — ${fitText} <span style="color:#6b7280;">(own heuristic)</span></div>`;
  }
    fsHtml += `<table style="width:100%;border-collapse:collapse;font-size:10px;"><tr style="color:#9ca3af;text-align:left;"><th style="padding:2px 6px;">Stint</th><th style="padding:2px 6px;">Laps</th><th style="padding:2px 6px;">Tyre</th><th style="padding:2px 6px;">Fuel</th></tr>`;
    // Start stint (stint 0) — carries its own share of boost fuel too, allocated physically like
    // the stop rows below (the Q2 rec the user types in already includes this portion, v6.27.4).
    const boostInStart = boostLapsList.filter(l => l >= stintStartOf(0) && l <= stintEndOf(0)).length;
    // A locked start (Q2 driven) is what's in the car - nothing gets added to it.
    const startFillRaw = fuel.lockedStart ? fuel.lockedStart : startFuelVal + Math.round(boostInStart * perBoostLap);
    const startFill = Math.min(TANK_MAX, startFillRaw);
    const startCapped = startFillRaw > TANK_MAX;
    let planTotal = startFill;
    fuel.startFill = startFill;
    fuel.stopFills = [];
    fsHtml += `<tr><td style="padding:2px 6px;color:#9ca3af;">Start</td><td style="padding:2px 6px;color:#f1f5f9;">${stintStartOf(0)}–${Math.max(stintStartOf(0), stintEndOf(0))}</td><td style="padding:2px 6px;font-weight:700;color:#f1f5f9;">${startComp}</td><td style="padding:2px 6px;font-weight:700;color:#f1f5f9;">${startFill}L${boostInStart ? `<span style="color:#f59e0b;font-size:9px;"> ⚡${boostInStart}</span>` : ''}${startCapped ? `<span style="color:${VERDICT.warn};font-size:9px;"> capped</span>` : ''}</td></tr>`;
 for (let i = 1; i <= fuel.stops; i++) {
 const stopIdx = i - 1;
 const stopLap = stopList[stopIdx];
 const stStart = stintStartOf(i);
 const stEnd = stintEndOf(i);
 const boostInStint = boostLapsList.filter(l => l >= stStart && l <= stEnd).length;
 const fillRaw = stintFuelOf(i) + Math.round(boostInStint * perBoostLap);
 const fill = Math.min(TANK_MAX, fillRaw);
 const fillCapped = fillRaw > TANK_MAX;
 planTotal += fill;
 fuel.stopFills.push({ lap: stopLap, fill });
 const comp = compoundForLap(stStart);
 fsHtml += `<tr><td style="padding:2px 6px;color:#9ca3af;">Stop ${i}</td><td style="padding:2px 6px;color:#f1f5f9;">${stStart}–${Math.max(stStart, stEnd)}</td><td style="padding:2px 6px;font-weight:700;color:#f1f5f9;">${comp}</td><td style="padding:2px 6px;font-weight:700;color:#f1f5f9;">${fill}L${stopLap ? `<span style="color:#6b7280;font-size:9px;"> @L${stopLap}</span>` : ''}${boostInStint ? `<span style="color:#f59e0b;font-size:9px;"> ⚡${boostInStint}</span>` : ''}${fillCapped ? `<span style="color:${VERDICT.warn};font-size:9px;"> capped</span>` : ''}</td></tr>`;
 }
  fsHtml += `</table>`;
  // v6.27.3: the carried-fuel total must match the stint rows above (the old bar showed
 // tyre.totalFuel — a dry-only mixed estimate that contradicted the fills; S113 R1 screenshot).
  fuel.carriedTotal = planTotal;
  fsHtml += `<div style="font-size:9px;color:#9ca3af;margin-top:4px;">Plan carries ~${planTotal}L (fills above, ⚡boost included) over ${fuel.stops} stop${fuel.stops !== 1 ? 's' : ''} · dry ${fuel.fuelPerLap}L/lap. Max tank ${TANK_MAX}L. Each fill covers its laps up to the pit + ~½ lap reserve (GPRO pits once the next lap can't be completed, so extra fuel only moves the pit later); the last stint gets +6% since there's no pit behind it.</div>`;
 if (wetContingency) fsHtml += `<div style="font-size:9px;color:${VERDICT.warn};margin-top:4px;">🌦 Weather contingency — the wet windows are only ${wetContingency.bandText} rain-probability: if the track is clearly dry at any forward pit, fit ${dryCompound} instead of Rain and the fuel numbers still hold (±few L). (own heuristic)</div>`;
  // Race length from GAPP's track row (by this race's name) first - the captured /TrackProfile can
  // be a different, earlier track, and a wait above the field's range is rejected by GPRO.
  rainWait = rainWaitPlan(analyze, (tyre && tyre.laps) || totalLaps, estimateLapsPerWeatherPeriod(track), tyre && tyre.pitLoss);
  fsHtml += wetStartLine(wetStart) + rainWaitLine(rainWait) + forecastEvidenceLine();
  const memLine = trackMemoryLine(trackName);
  if (memLine) fsHtml += `<div style="font-size:9px;color:#9ca3af;margin-top:4px;">📒 Your history here (race log): ${esc(memLine)}</div>`;
  fsHtml += `</div>`;
  h += fsHtml;
  }
  }

  // Track info - compact (game already shows full details)
 const trackPower = parseInt(track && (track.trackPower || track.power)) || 0;
 const trackHandl = parseInt(track && (track.trackHandl || track.handling)) || 0;
 const trackAccel = parseInt(track && (track.trackAccel || track.acceleration)) || 0;
 // Decision-summary board: one verdict
 // tile per section below, click-to-jump. Reuses the same pure calc functions the detailed
 // sections below call again - cheap and side-effect-free, so no behavior change to those.
 {
 const trackPhaForBoard = (trackPower || trackHandl || trackAccel) ? { power: trackPower, handling: trackHandl, accel: trackAccel } : null;
 const phaMatchForBoard = calcPhaMatch(car, trackPhaForBoard);
 const pushHoldForBoard = calcPushOrHoldSignal(car, track, trackPhaForBoard, tyre, wearParts);
  // Weather tile: DRY/RAIN alone reflects the race START, which reads as a contradiction when the
  // stint plan below switches compounds mid-race (real report: Portimao dry start, rain from the
  // 2nd forecast window, tile said DRY while the plan ran Rain from L18). 2-phase mixed races show
  // the direction; 3+ phases show MIXED — the Quick Summary carries the exact transition laps.
  const mixedWeather = !!(analyze && analyze.raceProfile && analyze.raceProfile.type === 'mixed');
  const weatherVerdict = mixedWeather
  ? (analyze.raceProfile.phases.length === 2
    ? (analyze.raceProfile.phases[0].condition === 'wet' ? 'RAIN→DRY' : 'DRY→RAIN')
    : 'MIXED')
  : (analyze && analyze.commitRain ? 'RAIN' : 'DRY');
  const weatherTone = mixedWeather ? 'warn' : (analyze && analyze.commitRain ? 'bad' : 'good');
  h += mkDecisionBoard([
  analyze ? { id: 'gpro-sec-weather', label: 'Weather', verdict: weatherVerdict, tone: weatherTone } : null,
  phaMatchForBoard ? { id: 'gpro-sec-pha', label: 'PHA Match', verdict: phaMatchForBoard.level === 'none' ? 'No match' : phaMatchForBoard.level, tone: phaMatchForBoard.level === 'perfect' ? 'good' : phaMatchForBoard.level === 'top' ? 'warn' : 'bad' } : null,
  pushHoldForBoard ? { id: 'gpro-sec-strategy', label: 'Strategy', verdict: `${pushHoldForBoard.metCount}/${pushHoldForBoard.total}`, tone: pushHoldForBoard.metCount === pushHoldForBoard.total ? 'good' : pushHoldForBoard.metCount === 0 ? 'bad' : 'warn' } : null,
  { id: 'gpro-sec-setup', label: 'Setup', verdict: 'view', tone: 'info' },
  ]);
 }

 // Track/Weather Forecast/Race Strategy sections removed 2026-08-13 from Race Setup (explicit user
 // request, pasted the full text of all three and confirmed "these parts aren't needed" after a
 // clarifying question). The "RACE QUICK SUMMARY" bar rendered earlier already covers the essential
 // numbers compactly (tyre+stops, total fuel, fuel/lap, stint fuel breakdown, weather, parts-fail
 // warnings) - these three sections were a longer restatement of the same underlying data. `tyre`/
 // `fuel`/`analyze` are all still fully computed and drive the Quick Summary and Car Setup/PHA
 // sections elsewhere on this page - only this display block is gone.


 // === DRIVER STRATEGY (RaceSetup.asp "Driver strategy" risk block) ===
 // Overtake/defend/start-approach/problem-pit-laps from our own RiskAdvisorService
 // (disclosed public heuristic - see calcDriverStrategyRecommendation for full rationale). Dry/wet
  // clear-track risk stay our own simple heuristic (out of that advisor's scope), reusing the CTR
  // already configured in Settings so what's submitted matches what the tyre/fuel calcs assumed.
  {
  let drHtml = '';
 drHtml += mkRec(mkRaceEngineerNarrative(driverRiskRec, track, driver, raceWetForRisk), 'info');
 drHtml += mkRow('...when attempting to overtake', `${driverRiskRec.overtakeRisk}`);
 drHtml += mkRow('...when defending his position', `${driverRiskRec.defendRisk}`);
 drHtml += mkRow('...when the track is clear and dry', `${driverRiskRec.dryRisk}`);
 drHtml += mkRow('...when the track is clear and wet', `${driverRiskRec.wetRisk}`);
 drHtml += mkRow('...if the car is malfunctioning', `${driverRiskRec.malfunctionRisk}`);
 drHtml += mkRow('Start of race', driverRiskRec.startRiskLabel);
 drHtml += mkRow('Pit on solvable problem if >', `${driverRiskRec.problemPitLaps} laps remaining`);
 // Your own record at tracks with the same overtaking rating (race log) - the evidence these dials
 // will be tuned against once enough races exist; shown, not applied.
 {
 const ovr = (track && track.overtaking) || ((D.trackPub && D.trackPub[(practice || {}).trackName || (track || {}).trackName]) || {}).overtaking;
 const same = ovr ? getRaceLog().filter((r) => r.risks && r.overtakes && ((D.trackPub[r.track] || {}).overtaking === ovr)) : [];
 if (same.length) {
 drHtml += `<div style="font-size:9px;color:${PALETTE.textDim};margin-top:4px;">📒 Your record on ${esc(ovr)}-overtaking tracks: ` + same.map((r) =>
 `${esc(r.track)} overtake ${r.risks.overtake}/defend ${r.risks.defend} → made ${r.overtakes.success}/${r.overtakes.attempts}, lost ${r.overtakes.onYouSuccess}/${r.overtakes.onYou}${r.driverMistakes && r.driverMistakes.length ? `, ${r.driverMistakes.length} mistake${r.driverMistakes.length !== 1 ? 's' : ''}` : ''}, P${r.startPos}→P${r.finishPos}`).join(' · ') + '</div>';
 }
 }
 const strategyTip = calcStrategyTip(driverRiskRec.overtaking, raceWetForRisk, rainAvgForRisk);
 if (strategyTip) drHtml += `<div style="font-size:9px;color:#9ca3af;padding-left:4px;margin-top:2px;">💡 ${strategyTip}</div>`;
 const distanceTip = calcDistanceTip(distanceKm, driver && driver.stamina);
 if (distanceTip) drHtml += `<div style="font-size:9px;color:#9ca3af;padding-left:4px;margin-top:2px;">⏱️ ${distanceTip}</div>`;
 const ctrGainForRisk = calcCtrTimeGain(lookupSeasonTrack((practice||{}).trackName || (track||{}).trackName), ctr);
 if (ctrGainForRisk) {
 drHtml += mkRow(`Time gain from CTR ${ctr}`, `~${ctrGainForRisk.total}s (${ctrGainForRisk.perLap}s/lap)`);
 drHtml += `<div style="font-size:9px;color:#f59e0b;padding-left:4px;">Own linear-scaling estimate from GPRO Analyzer's CTR=100 season data - not a disclosed formula.</div>`;
 }
  drHtml += `<div style="font-size:9px;color:#9ca3af;padding-left:4px;">Track passing: ${driverRiskRec.overtaking}${driverRiskRec.longRace ? ' | long race - stamina factored in' : ''}</div>`;

  // Overtaking Decision Matrix (from Elite spreadsheet models)
  // reward/risk ratio → decision: >1.5 attack, >1.0 opportunities, >0.7 patient, else defend
  {
  const overtakingDifficulty = { 'Very Easy': 20, 'Easy': 35, 'Normal': 50, 'Hard': 65, 'Very Hard': 80 };
  const diffVal = overtakingDifficulty[driverRiskRec.overtaking] || 50;
  const rewardBase = 80 - (diffVal * 0.3);
  const riskBase = 30 + (diffVal * 0.3);
  const ratio = riskBase > 0 ? rewardBase / riskBase : 1.0;
  const decision = ratio > 1.5 ? 'Attack aggressively — high reward, manageable risk' : ratio > 1.0 ? 'Look for opportunities — reward outweighs risk' : ratio > 0.7 ? 'Be patient — wait for mistakes' : 'Focus on defense — risk outweighs reward';
  const decColor = ratio > 1.5 ? '#10b981' : ratio > 1.0 ? '#f59e0b' : ratio > 0.7 ? '#f59e0b' : '#ef4444';
  drHtml += `<div style="margin-top:6px;padding:4px 8px;background:#1e293b;border-radius:4px;font-size:10px;border-left:3px solid ${decColor};">`;
  drHtml += `<div style="color:${decColor};font-weight:700;">⚡ Overtake Decision: ${decision}</div>`;
  drHtml += `<div style="color:#9ca3af;font-size:9px;">Reward/Risk ratio: ${ratio.toFixed(2)} (reward: ${Math.round(rewardBase)}, risk: ${Math.round(riskBase)})</div>`;
  drHtml += `</div>`;
  }

  drHtml += `<div style="font-size:9px;color:#f59e0b;margin-top:4px;">Overtake/defend/start/problem-pit from our own disclosed risk heuristic (not a game formula, not GAPP). Dry/wet clear-track risk still our own simple CTR-based estimate.</div>`;

 // Historical cross-check (D.trackHistory/D.trackInsights - real GPRO Analyzer success-rate
 // data, was sitting completely unused via lookupTrackHistory/lookupTrackInsight until found
 // during a 2026-07-19 dead-code audit). Currently only covers Spa GP; gracefully absent
 // elsewhere. This is a plain historical cross-check, not a replacement for the risk dials
 // above - shown separately so the two don't get confused as the same claim.
 {
 const histTrackName = (practice||{}).trackName || (track||{}).trackName || '';
 const insight = lookupTrackInsight(histTrackName, league);
 if (insight) {
 let histHtml = '';
 histHtml += mkRow('Overtaking success rate', insight.overtakingRisk);
 histHtml += mkRow('Defending success rate', insight.defensiveRisk);
 histHtml += mkRow('Clear-track (dry) success rate', insight.clearTrackRisk);
 histHtml += mkRow('Malfunction-risk success rate', insight.malfunctionRisk);
 histHtml += mkRow('Most common strategy', `${insight.bestStopCount}-stop`);
 drHtml += `<details style="margin-top:6px;"><summary style="cursor:pointer;color:#60a5fa;font-size:10px;font-weight:700;">Historical cross-check (${league || 'Amateur'}, ${histTrackName})</summary>${histHtml}<div style="font-size:9px;color:#6b7280;margin-top:2px;">From GPRO Analyzer's crowd-sourced race history, not a live formula - a reference point, not a recommendation.</div></details>`;
 }
 }

 // Track intel + prize money (Excel port: BLACK STAR RACING Heino.xlsx "GPRO Single by Jay").
 // Uses the same fuzzy keying as lookupPlainTrackTable; each line shows only when the source
 // table has the data (trackPub = 64 tracks, trackHistoryRisk = 43 tracks). Independent of the
 // historical cross-check above - it's reference data (block/pass, league risk norm, prize
 // ladder), not a replacement for the live risk dials.
 {
 const lgForIntel = league || 'Amateur';
 const trackNameForIntel = (practice||{}).trackName || (track||{}).trackName || '';
 const pubEntry = lookupPlainTrackTable(trackNameForIntel, 'trackPub');
 const riskEntry = lookupPlainTrackTable(trackNameForIntel, 'trackHistoryRisk');
 const pm = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.prizeMoney) ? GPRO_DATA.prizeMoney : null;
 if (pubEntry || riskEntry || (pm && pm.race && pm.race[lgForIntel])) {
 let tiHtml = '';
 if (pubEntry) {
 const tsp = pubEntry.data;
 const leagueBp = (tsp.blockPassByLeague && tsp.blockPassByLeague[lgForIntel] != null) ? tsp.blockPassByLeague[lgForIntel] : null;
 tiHtml += mkRow('Block/pass ratio', `${tsp.blockPass != null ? tsp.blockPass : '?'}${leagueBp != null ? ` (${lgForIntel}: ${leagueBp})` : ''}${tsp.energy != null ? ' · Energy ' + tsp.energy : ''}`);
 if (tsp.overtaking) tiHtml += mkRow('Overtaking', tsp.overtaking);
 if (tsp.qTemp != null) tiHtml += mkRow('Track temp (Q ref)', tsp.qTemp + '°C');
 }
 if (riskEntry) {
 const h = riskEntry.data;
 const lk = lgForIntel.toLowerCase();
 const pushKeys = ['Keep on track', 'Push a little', 'Push a lot', 'Push to limit'];
 const counts = pushKeys.map(k => (h[k] && h[k][lk] != null) ? h[k][lk] : 0);
 const total = counts.reduce((a, b) => a + b, 0);
 const stopKeys = ['1 stop', '2 stops', '3 stops', '4 stops', '5 stops'];
 let bestStop = null; let bestStopN = -1;
 for (const k of stopKeys) {
 const v = (h[k] && h[k][lk] != null) ? h[k][lk] : 0;
 if (v > bestStopN) { bestStopN = v; bestStop = k; }
 }
 const dm = (h['Driver Mistake (avg)'] && h['Driver Mistake (avg)'][lk] != null) ? h['Driver Mistake (avg)'][lk] : null;
 if (total > 0) {
 const p = counts.map(c => Math.round((c / total) * 100));
 tiHtml += mkRow(`Risk norm (${lgForIntel})`, `Keep ${p[0]}% · Little ${p[1]}% · Lot ${p[2]}% · Limit ${p[3]}%`);
 }
 if (bestStop) tiHtml += mkRow('Most common stops', bestStop);
 if (dm != null) tiHtml += mkRow('Driver mistake (avg)', dm + 's/lap');
 }
 if (pm && pm.race && pm.race[lgForIntel] && pm.qual && pm.qual[lgForIntel]) {
 const q = pm.qual[lgForIntel]; const r = pm.race[lgForIntel];
 const fp = (arr, i) => (arr[i] != null) ? '$' + (arr[i] / 1e6).toFixed(2) + 'M' : '?';
 tiHtml += mkRow(`Prize money (${lgForIntel})`, `Race P1 ${fp(r, 0)} · P10 ${fp(r, 9)} · P20 ${fp(r, 19)} · Qual P1 ${fp(q, 0)}`);
 const fsArr = pm.finalStandings && pm.finalStandings[lgForIntel];
 if (pm.fastestLap || fsArr) tiHtml += mkRow('Bonuses', `${pm.fastestLap ? `Fastest lap ${fp([pm.fastestLap], 0)}` : ''}${fsArr ? `${pm.fastestLap ? ' · ' : ''}Season P1 ${fp(fsArr, 0)} · P10 ${fp(fsArr, 9)}` : ''}`);
 }
 if (tiHtml) {
 drHtml += `<details style="margin-top:2px;"><summary style="cursor:pointer;color:#60a5fa;font-size:10px;font-weight:700;">Track intel + prize money (${esc(trackNameForIntel || '?')})</summary>${tiHtml}<div style="font-size:9px;color:#6b7280;margin-top:2px;">From BLACK STAR RACING Heino.xlsx "GPRO Single by Jay" (v1.69.11.A) port - historical reference data, not a live formula.</div></details>`;
 }
 }
 }

  if (boostLapsList.length) {
  drHtml += mkRow('Suggested boost laps', boostLapsList.join(', '));
  drHtml += `<div style="font-size:9px;color:#9ca3af;padding-left:4px;">${boostNote}</div>`;
  // Boost fuel is already folded into totalFuel/fuelPerStint above — show the integrated total
  if (boostExtraFuel > 0) {
  drHtml += mkRow('Boost fuel (included)', `+${boostExtraFuel}L already in the ~${fuel ? (fuel.carriedTotal || fuel.totalFuel) : '?'}L the plan carries`);
  }
  }
  h += mkSection('Driver Strategy', drHtml, 'gpro-sec-driver-strategy');
  }

 // === CAR SETUP TABLE ===
 // Q1 uses practice temp, Q2 uses raceQ1 temp (Q2 & race start share weather), Race uses avg
 let q1Temp = 25, q2Temp = 25;
 let raceWet = false;
 const rSegs = [];
  // Auto-detect Q1/Q2 wet state (DOM rain icon, falling back to race-start forecast rain%), kept
  // in sync on every load until the user manually overrides a dropdown at least once.
  // Manual flags were already cleared above (before earlyDomTemps) — no need to clear again.
  const rsDomTemps = scrapeSessionTempsFromDOM();
 const rsAutoQ1Wet = rsDomTemps && rsDomTemps.q1Rain !== null ? rsDomTemps.q1Rain : !!(analyze && analyze.segs[0].rainLikely);
 const rsAutoQ2Wet = rsDomTemps && rsDomTemps.q2Rain !== null ? rsDomTemps.q2Rain : !!(analyze && analyze.segs[0].rainLikely);
 let q1Wet = resolveSessionWet('gpro_q1_wet', rsAutoQ1Wet);
 let q2Wet = resolveSessionWet('gpro_q2_wet', rsAutoQ2Wet);
 if (weather) {
 // GAPP's own reference implementation (calcs.py) scrapes the page's single-value "Practice/
 // Qualify 1" and "Qualify 2/Race start" temp boxes directly from the DOM (img[name=WeatherQ]/
 // [name=WeatherR]) - there's no API field for them, only the 4 race-forecast segments. Match
 // that exactly when the widget is on this page; otherwise fall back to approximating from
 // segment 1's low/high range.
 const domTemps = rsDomTemps;
 const pTL = parseFloat(weather.raceQ1TempLow) || 25;
 const pTH = parseFloat(weather.raceQ1TempHigh) || 25;
 q1Temp = (domTemps && domTemps.q1 !== null) ? domTemps.q1 : pTL;
 q2Temp = (domTemps && domTemps.q2 !== null) ? domTemps.q2 : pTH;
 // Race temperature: matches GAPP's rTemp exactly — average of all 8 low/high values across the
 // 4 real race-forecast segments. The widget's "Qualify 2/Race start" box (domTemps.q2) is only
 // the RACE-START reading; a fixed setup serves all 4 segments, so a whole-race average is correct.
 raceTemp = raceForecastAvgTemp(weather);
 // Race wet setup flag: RaceSetup.asp uses the Q2/Race-start weather box for the setup submitted
 // before the start. Prefer that live DOM indicator when present; use forecast segment 1 only when
 // the page widget is unavailable, preventing stale or rounded forecast data from selecting the
 // wrong wet/dry setup branch.
 for (let i = 1; i <= 4; i++) {
 rSegs.push(Math.max(parseInt(weather[`raceQ${i}RainPLow`] || 0), parseInt(weather[`raceQ${i}RainPHigh`] || 0)));
 }
 raceWet = (rsDomTemps && rsDomTemps.q2Rain !== null) ? plannedStartWet(rsDomTemps.q2Rain, rSegs[0], (practice || {}).trackName || (track || {}).trackName) : !!(analyze && analyze.segs[0].rainLikely);
 } else if (track) {
 const t = parseFloat(track.trackTemp || track.temperature) || 25;
 q1Temp = q2Temp = raceTemp = t;
 }
 const setupTrackPower = trackPower || MONTREAL_POWER;
 const raceTrackName = (practice && practice.trackName) || (track && track.trackName) || '';
 // Car Setup Race column = the DOMINANT race condition (most laps), because the single submitted
 // setup is fixed for the whole weekend and should optimise the majority of the race. A brief wet
 // OPENING stint (e.g. Monza's ~14 wet laps vs ~39 dry) is handled by just starting on rain tyres,
 // not by wet-optimising the setup. Starts wet separately later for the tyre/fuel plan, which is a
 // different decision (compound choice) from the setup numbers. (v6.28.2: the Race VALUES were
 // still computed from raceWet - only the column's icon followed dominantWet - so a wet-start,
 // dry-dominated race showed wet numbers under a sun icon.)
 let dominantWet = raceWet;
 if (analyze && analyze.raceProfile && analyze.raceProfile.phases && analyze.raceProfile.phases.length) {
 const ph = analyze.raceProfile.phases;
 const wetLaps = ph.filter(p => p.condition === 'wet').reduce((a, p) => a + p.laps, 0);
 const dryLaps = ph.filter(p => p.condition === 'dry').reduce((a, p) => a + p.laps, 0);
 dominantWet = wetLaps > dryLaps;
 }
 let setup = calcCarSetupSmart(q1Temp, q2Temp, raceTemp, q1Wet, q2Wet, dominantWet, setupTrackPower, raceTrackName, driver, car);
 // Shared column spec for mkSetupTableInner - used by both the initial render below and
 // updateRaceSetupInPlace's post-weather-change table rebuild further down.
 const raceSetupColumns = (curQ1Wet, curQ2Wet, curRaceWet) => [
 { key: 'Q1', label: `Q1 (${q1Temp.toFixed(0)}°C) <select id="gpro-q1-weather" style="font-size:9px;background:#1f2937;color:#f9fafb;border:1px solid #374151;border-radius:3px;"><option value="0"${!curQ1Wet ? ' selected' : ''}>☀️ Dry</option><option value="1"${curQ1Wet ? ' selected' : ''}>🌧️ Wet</option></select>` },
 { key: 'Q2', label: `Q2 (${q2Temp.toFixed(0)}°C) <select id="gpro-q2-weather" style="font-size:9px;background:#1f2937;color:#f9fafb;border:1px solid #374151;border-radius:3px;"><option value="0"${!curQ2Wet ? ' selected' : ''}>☀️ Dry</option><option value="1"${curQ2Wet ? ' selected' : ''}>🌧️ Wet</option></select>` },
 { key: 'Race', label: `Race (${raceTemp.toFixed(0)}°C ${curRaceWet ? '🌧️' : '☀️'})`, highlight: true },
 ];
 const startIsWet = raceWet; // race STARTS wet (ground truth for the opening compound)
 // When the race starts wet but is dominated by dry (or vice versa), note the difference rather
 // than silently showing a setup that doesn't match the opening compound.
 if (setup) {
 const ma = calcMarginOfAcceptance(driver);
 let setupHtml = `<div data-setup-table style="overflow-x:auto;">` + mkSetupTableInner(setup, raceSetupColumns(q1Wet, q2Wet, dominantWet)) + `</div>`;
 if (ma !== null) {
 const maColor = ma <= 60 ? '#10b981' : ma <= 90 ? '#f59e0b' : '#ef4444';
 setupHtml += `<div style="margin-top:6px;font-size:10px;"><span style="color:#9ca3af;">Margin of Acceptance:</span> <span style="color:${maColor};font-weight:700;">${ma}</span> <span style="color:#6b7280;">(${ma <= 60 ? 'precise' : ma <= 90 ? 'moderate' : 'wide'} - smaller = better)</span></div>`;
 }
 // Elite wing split optimization: pilot satisfied with FW+RW sum; shift ±50 to find preference
 {
 const ws = calcWingSplitSuggestion(driver, setup && setup.Race);
 if (ws) {
 setupHtml += `<div style="margin-top:4px;font-size:9px;color:#6b7280;">Wing split: FW ${ws.currentFw} / RW ${ws.currentRw} (sum ${ws.sum}) — ${ws.note}</div>`;
 }
 }
  // Copy setup buttons
  setupHtml += `<div style="margin-top:6px;display:flex;gap:4px;flex-wrap:wrap;">`;
  setupHtml += `<button id="gpro-copy-race" style="background:#10b981;color:#fff;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;font-size:10px;">📋 Copy Race Setup</button>`;
  setupHtml += `<button id="gpro-copy-q1" style="background:#3b82f6;color:#fff;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;font-size:10px;">📋 Copy Q1</button>`;
  setupHtml += `<button id="gpro-copy-q2" style="background:#8b5cf6;color:#fff;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;font-size:10px;">📋 Copy Q2</button>`;
  setupHtml += `</div>`;
   // Mixed weather: show alternative setup for when conditions change. The table is optimised for
   // the DOMINANT condition; when the race STARTS wet (rare but real, e.g. Monza), you still put on
   // rain tyres for the wet opening — that's a compound choice, separate from the setup numbers.
   if (analyze && analyze.raceProfile && analyze.raceProfile.type === 'mixed' && analyze.raceProfile.transitions.length > 0) {
   const t = analyze.raceProfile.transitions;
   const transDesc = t.map(tr => `Lap ${tr.lap}: ${tr.from === 'dry' ? '☀→🌧' : '🌧→☀'}`).join(' → ');
   // Compute both dry and wet setups
   const wetSetup = calcCarSetupSmart(q1Temp, q2Temp, raceTemp, q1Wet, q2Wet, true, setupTrackPower, raceTrackName, driver, car);
   const drySetup = calcCarSetupSmart(q1Temp, q2Temp, raceTemp, q1Wet, q2Wet, false, setupTrackPower, raceTrackName, driver, car);
   const dominantWetVal = dominantWet;
   const altSetup = dominantWetVal ? (drySetup && drySetup.Race) : (wetSetup && wetSetup.Race);
   const altLabel = dominantWetVal ? 'DRY' : 'WET';
   const domLabel = dominantWetVal ? 'WET' : 'DRY';
   setupHtml += `<div data-mixed-weather-note style="margin-top:8px;padding:6px 8px;background:#1e293b;border-radius:4px;border-left:3px solid #3b82f6;">`;
   setupHtml += `<div style="color:#3b82f6;font-weight:700;font-size:10px;">🌦️ Weather transitions: ${transDesc}</div>`;
   if (altSetup) {
   setupHtml += `<div style="color:#d1d5db;font-size:10px;margin-top:3px;">When conditions change, switch to ${altLabel}: FW=${altSetup['Front Wing']} RW=${altSetup['Rear Wing']} E=${altSetup['Engine']} B=${altSetup['Brakes']} G=${altSetup['Gearbox']} S=${altSetup['Suspension']}</div>`;
   }
   setupHtml += `<div style="color:#9ca3af;font-size:9px;margin-top:2px;">Setup is optimised for the dominant ${domLabel} conditions.${startIsWet ? ' The race <b>starts</b> on rain — use rain tyres for the opening stint, then the table setup applies once dry.' : ''}</div>`;
   setupHtml += `</div>`;
   }
 h += mkSection('Car Setup', setupHtml +
  `<span style="font-size:9px;color:#6b7280;">Track-adjusted (P=${trackPower}). 🌧️=Wet modifiers applied. Setup source: ${setup.source === 'gapp' ? 'driver+car-aware (per-track)' : 'temperature-only (legacy)'}.</span>` +
 wingSplitLabel(setup.Race) + mkHappyRangeLabel(driver), 'gpro-sec-setup');
 }

  // Car Parts Wear prediction lives on UpdateCar.asp only (where it drives real upgrade/downgrade
  // recommendations) - not needed here on RaceSetup.asp.

  // Race Weekend Checklist — quick pre-race "don't forget" summary
  {
  const checks = [];
    if (fuel && fuel.fromDomFuelStart) {
    // Same number as the F&T Start row (which already carries stint 1's boost laps) - reused, not
    // recomputed (the old recompute used a different lap boundary than the table, v6.27.7).
    const firstStopLap = (fuel.stopLaps && fuel.stopLaps.length) ? fuel.stopLaps[0] : (fuel.laps || 0);
    const boostInStartChk = boostLapsList.filter(l => l <= firstStopLap).length;
    const boostLChk = (boostLapsList.length && boostExtraFuel > 0) ? Math.round(boostInStartChk * boostExtraFuel / boostLapsList.length) : 0;
    const startRecChk = fuel.startFill != null ? fuel.startFill : Math.min(TANK_MAX, fuel.stint1Fuel + boostLChk);
    checks.push({ ok: true, text: `Start fuel: set ${startRecChk}L in Q2${boostInStartChk ? ` (incl ~${boostLChk}L ⚡boost)` : ''}` });
    }
    else if (fuel) checks.push({ ok: false, text: `Enter start fuel in Q2: ~${fuel.fuelPerStint}L per stint` });
    if (chosenTyreResult) {
    const stopText = fuel.stops > 0 ? `${fuel.stops} stop${fuel.stops !== 1 ? 's' : ''}` : 'no stops';
    const weatherNote = (analyze && analyze.raceProfile && analyze.raceProfile.type === 'mixed') ? ` (+${analyze.raceProfile.transitions.length} weather)` : '';
    checks.push({ ok: true, text: `Tyre: ${chosenTyreResult.name} (${stopText}${weatherNote})` });
    // Show fuel per stop with compound
    if (fuel && fuel.stops > 0) {
     // Quote the F&T table's own per-stop fills - the old even split (totalFuel / stints, e.g. 87L
     // at Austin) contradicted the 84L / 94L rows printed above it.
     if (fuel.stopFills && fuel.stopFills.length) checks.push({ ok: true, text: `Stop fills: ${fuel.stopFills.map(sf => `${sf.fill}L @L${sf.lap}`).join(', ')}` });
     if (fuel.tyreStops !== undefined && fuel.stops > fuel.tyreStops) {
      checks.push({ ok: false, text: `⚠️ ${fuel.stops - fuel.tyreStops} extra fuel stop(s) needed (tank max ${TANK_MAX}L)` });
     }
    }
    }
  if (analyze && analyze.commitRain) checks.push({ ok: false, text: 'Rain expected — load Rain tyres' });
  // Mixed weather: remind about compound switches at transitions
  if (analyze && analyze.raceProfile && analyze.raceProfile.type === 'mixed' && analyze.raceProfile.transitions.length > 0) {
  const t = analyze.raceProfile.transitions;
  const dryName = chosenTyreResult && !chosenTyreResult.isRain ? chosenTyreResult.name : 'Dry compound';
  t.forEach(tr => {
  const action = tr.to === 'wet' ? `Switch to Rain (from ${dryName})` : `Switch to ${dryName} (from Rain)`;
  checks.push({ ok: false, text: `Lap ${tr.lap}: ${action}` });
  });
  }
  if (car) {
  const failParts = wearParts.filter(p => p.willFail);
  if (failParts.length > 0) checks.push({ ok: false, text: `${failParts.length} part(s) will fail: ${failParts.map(p => p.name).join(', ')}` });
  }
  if (driver) {
  const conc = numOrDefault(driver.concentration, 50);
  if (conc < 60) checks.push({ ok: false, text: `Low concentration (${conc}) — higher error risk` });
  }
  if (checks.length > 0) {
  let checkHtml = `<div style="display:flex;flex-wrap:wrap;gap:4px;">`;
  checks.forEach(c => {
  const color = c.ok ? '#10b981' : '#f59e0b';
  checkHtml += `<div style="padding:3px 8px;background:#1e293b;border-radius:4px;font-size:9px;border-left:2px solid ${color};"><span style="color:${c.ok ? '#10b981' : '#f59e0b'};">${c.ok ? '✅' : '⚠️'}</span> <span style="color:#d1d5db;">${c.text}</span></div>`;
  });
  checkHtml += `</div>`;
  h += `<div style="margin-bottom:8px;"><div style="font-size:10px;color:#60a5fa;font-weight:700;margin-bottom:4px;">🏁 Race Weekend Checklist</div>${checkHtml}</div>`;
  }
   }

  // Driver feedback lookup (Validation.tsv port → D.validationFeedback). GPRO's one <select>
  // per setup element never shows the *numeric* nudge, only these radio lines; the sheet's ±1..3
  // scale is the strength/direction of the driver's complaint, and each line's own wording
  // encodes the action (raise/lower, to the back/front). This is read-only reference data —
  // no live detection attempt (the exact radio line the driver said this stint is only shown on
  // TrackHistory/race replay pages we don't parse yet).
  {
  const fb = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.validationFeedback) ? GPRO_DATA.validationFeedback : null;
  if (fb) {
  const fbGroups = [
  { key: 'Downforce (Fwing/ Rwing)', field: 'Front/Rear Wing', hintPos: 'Lower wing (less downforce)', hintNeg: 'Raise wing (more downforce)' },
  { key: 'Engine', field: 'Engine', hintPos: 'Favor lower revs', hintNeg: 'Favor higher revs' },
  { key: 'Brakes', field: 'Brakes', hintPos: 'Move balance to the back', hintNeg: 'Move balance to the front' },
  { key: 'Gear', field: 'Gearbox', hintPos: 'Lower gear ratio', hintNeg: 'Raise gear ratio' },
  { key: 'Suspension', field: 'Suspension', hintPos: 'Softer (lower rigidity)', hintNeg: 'Stiffer (raise rigidity)' },
  ];
  let rows = [];
  fbGroups.forEach(g => {
  const lines = fb[g.key];
  if (!lines) return;
  Object.keys(lines).forEach(k => {
  const v = parseInt(k) || 0;
  // GPRO's radio scale: '+' = driver-says-too-much, '-' = driver-says-too-little; the sheet
  // stores them as string keys so re-sort numerically.
  rows.push({ field: g.field, sign: v > 0 ? '+' : '−', nudge: v > 0 ? g.hintPos : g.hintNeg, msg: lines[k], w: Math.abs(v) });
  });
  });
  rows.sort((a, b) => (a.field === b.field) ? (b.w - a.w) : a.field.localeCompare(b.field));
  const badged = (sign) => `<span style="display:inline-block;width:16px;text-align:center;font-weight:700;color:${sign === '+' ? '#f59e0b' : '#60a5fa'};">${sign}</span>`;
  let fbHtml = `<input id="gpro-fb-filter" style="width:100%;box-sizing:border-box;padding:5px 8px;background:#111827;color:#e5e7eb;border:1px solid #374151;border-radius:6px;font-size:11px;margin-bottom:6px;" placeholder="Filter feedback lines… (e.g. rigid, straights, balance)">`;
  fbHtml += `<div id="gpro-fb-list">` + rows.map(r => `<div class="gpro-fb-row" data-q="${esc((r.msg + ' ' + r.field).toLowerCase())}" style="${ST.row}"><span style="${ST.label}"><span style="display:inline-block;min-width:64px;">${esc(r.field)}</span>${badged(r.sign)}</span><span style="${ST.value}">${esc(r.msg)} <span style="color:#6b7280;font-weight:400;font-size:9px;">→ ${esc(r.nudge)}</span></span></div>`).join('') + `</div>`;
  h += mkSection('Driver feedback → setup', fbHtml + `<span style="font-size:9px;color:${PALETTE.textDim};">From BLACK STAR RACING Heino.xlsx "Validation" port. Read-only reference — the exact line your driver said this stint isn't detected automatically.</span>`, 'gpro-sec-feedback');
  }
  }

  // Autopilot / "Fill this page's form". Start tyre/fuel come from Q1/Q2 (the page locks them);
  // team-mate passing has no advisor logic, so it stays as GPRO has it. Wait-to-pit: rainWaitPlan.
  {
  const rv = setup && setup.Race;
  const fields = {};
  if (rv) Object.assign(fields, { FWing: rv['Front Wing'], RWing: rv['Rear Wing'], Engine: rv['Engine'], Brakes: rv['Brakes'], Gear: rv['Gearbox'], Suspension: rv['Suspension'] });
  const fills = (fuel && fuel.stopFills) || null;
  if (fills) for (let i = 1; i <= 5; i++) fields['FuelStop' + i] = fills[i - 1] ? fills[i - 1].fill : 0;
  if (driverRiskRec) Object.assign(fields, { RiskOver: driverRiskRec.overtakeRisk, RiskDefend: driverRiskRec.defendRisk, DriverRisk: driverRiskRec.dryRisk, RiskWet: driverRiskRec.wetRisk, DriverRiskProb: driverRiskRec.malfunctionRisk, StartRisk: driverRiskRec.startRisk, AskPits: 1, LapsStopProb: driverRiskRec.problemPitLaps });
  const boosts = (boostLapsList || []).slice().sort((a, b) => a - b);
  for (let i = 1; i <= 3; i++) fields['BoostLap' + i] = boosts[i - 1] || 0;
  // GPRO validates the wait against the range printed beside the box ("(0 - 75)" at Brands Hatch)
  // and rejects the whole confirm otherwise: "The number of laps to wait before pitting when the
  // track gets wet is invalid" (autopilot run, 2026-11-11). Clamp to that printed max; if it can't
  // be read, leave the box as GPRO has it.
  // ALWAYS set: GPRO carries the last race's value into the form (75 from Brands Hatch sat in
  // Slovakiaring's 0-53 box), so leaving it untouched posts an invalid number. Not staying out = 0
  // (wiki/Newbie Guide default: pit as soon as it starts raining).
  {
  const waitMax = fieldRangeMax('LapsWaitPitRain');
  const want = (rainWait && rainWait.stayOut) ? rainWait.wait : 0;
  fields.LapsWaitPitRain = waitMax != null ? Math.min(want, waitMax) : 0;
  }
  // Wiki/Newbie Guide: GPRO dries the whole track at once, so a car on Rain should pit for dry
  // tyres as soon as it stops raining - wait 0 (GPRO's default is 3).
  fields.LapsWaitPitDry = 0;
  // Snapshot of what was planned against which forecast - read back when the race is logged.
  {
  const nr = nextRaceInfo();
  if (nr && nr.key && analyze && analyze.segs) {
  const lpp = Math.round(estimateLapsPerWeatherPeriod(track) || LAPS_PER_PERIOD_FALLBACK);
  saveRaceForecast(nr.key, { track: trackName || null, laps: totalLaps,
  windows: analyze.segs.map((sg, k) => ({ rainMin: sg.rainMin, rainMax: sg.rainMax, startLap: k * lpp + 1, endLap: k === 3 ? totalLaps : Math.min((k + 1) * lpp, totalLaps) })),
  lapsWaitPitRain: fields.LapsWaitPitRain != null ? fields.LapsWaitPitRain : null });
  }
  }
  const raceDryCode = tyre && tyre.bestDry ? TYRE_CODES[tyre.bestDry.name] : null;
  if (raceDryCode) Object.assign(fields, { StartTyres: { ifEnabled: startIsWet ? TYRE_CODES.Rain : raceDryCode }, DryTyres: { ifEnabled: raceDryCode }, RainTyres: { ifEnabled: TYRE_CODES.Rain } });
  // Confirmed for this race = Q2 driven (Confirm enabled) and GPRO shows a saved setup (FWing is 0
  // until the first confirm of a race). Then the page is left exactly as GPRO saved it - no
  // pre-fill, no autopilot re-post (user, 2026-10-31: "submit and don't touch again").
  const confirmEl = document.querySelector('[name="btnConfirmSettings"]');
  const savedFw = document.querySelector('input[name="FWing"]');
  const alreadyConfirmed = !!(confirmEl && !confirmEl.disabled && savedFw && parseInt(savedFw.value) > 0);
  try {
  const nrk = (nextRaceInfo() || {}).key;
  if (nrk) {
  const domV = (n) => { const e = document.querySelector(`[name="${n}"]`); return e ? (e.tagName === 'SELECT' ? (e.options[e.selectedIndex] || {}).text : e.value) : null; };
  const num = (x) => (x == null || x === '' || isNaN(+x) ? null : +x);
  const fromPage = alreadyConfirmed;
  const pw = calcPartsWear(carData, driver, ctr, trackName) || [];
  saveRacePlanSnapshot(nrk, {
  at: Date.now(), confirmed: alreadyConfirmed, track: trackName || null, laps: totalLaps,
  startTyre: fromPage ? domV('StartTyres') : (startIsWet ? 'Rain' : (tyre && tyre.bestDry ? tyre.bestDry.name : null)),
  fills: [1, 2, 3, 4, 5].map((k) => num(fromPage ? domV('FuelStop' + k) : fields['FuelStop' + k])),
  boost: [1, 2, 3].map((k) => num(fromPage ? domV('BoostLap' + k) : fields['BoostLap' + k])).filter((x) => x > 0),
  waitRain: num(fromPage ? domV('LapsWaitPitRain') : fields.LapsWaitPitRain), waitDry: num(fromPage ? domV('LapsWaitPitDry') : fields.LapsWaitPitDry),
  stopLaps: fuel && fuel.stopLaps ? fuel.stopLaps.slice() : null, fuelPerLap: fuel ? num(fuel.fuelPerLap) : null,
  compound: chosenTyreResult ? chosenTyreResult.name : null, stops: chosenTyreResult ? chosenTyreResult.stops : null, lifeLaps: chosenTyreResult ? chosenTyreResult.lifeLaps || null : null,
  partWear: pw.map((p) => ({ name: p.name, start: p.wear, race: Math.round(p.raceWear * 10) / 10 })),
  failLine: FAIL_LINE(),
  weatherChanges: analyze && analyze.raceProfile && analyze.raceProfile.transitions ? analyze.raceProfile.transitions.map((t) => t.lap) : [],
  });
  }
  } catch (e) { logError('race plan snapshot failed', e); }
  // A saved race setup is left alone ("submit once") - but if what GPRO saved can't reach the flag
  // sensibly, say so on the panel and in the copilot's log (S113 R11 Las Vegas: saved refuels 33/34 L
  // after a 41 L start = a stop every ~7 laps). GPRO accepts a re-confirm until 1h30 before the start.
  let savedWarn = '';
  if (alreadyConfirmed && fuel && fuel.stopLaps && analyze && analyze.raceProfile) {
  try {
  const dv = (n) => { const e = document.querySelector(`[name="${n}"]`); return e ? parseFloat(e.value) || 0 : 0; };
  const dryR = parseFloat(fuel.fuelPerLap) || 0;
  const sim = simulateSavedFuel(totalLaps, analyze.raceProfile.phases, dryR, dryR * wetFuelRatio(trackName), dv('FuelStart'), [1, 2, 3, 4, 5].map((k) => dv('FuelStop' + k)), chosenTyreResult && chosenTyreResult.lifeLaps);
  const planStops = fuel.stopLaps.length;
  const setupOff = rv ? ['FWing:Front Wing', 'RWing:Rear Wing', 'Engine:Engine', 'Brakes:Brakes', 'Gear:Gearbox', 'Suspension:Suspension'].filter((p) => { const [f, k] = p.split(':'); return Math.abs(dv(f) - (rv[k] || 0)) > 50; }).map((p) => p.split(':')[0]) : [];
  const bits = [];
  if (sim.ranOut || sim.totalStops > planStops + 1) bits.push(`the saved refuels would mean ${sim.totalStops} stops (plan ${planStops})${sim.ranOut ? `, out of fuel on lap ${sim.ranOut}` : ''}`);
  if (setupOff.length) bits.push(`the saved car setup is far from the plan on ${setupOff.join('/')}`);
  if (bits.length) {
  savedWarn = `GPRO's saved race setup: ${bits.join('; ')}. Race setup can still be re-confirmed until 1h30 before the start (start fuel and tyres stay locked).`;
  h = `<div style="background:#3b0d0d;border:1px solid #ef4444;color:#fecaca;font-size:11px;padding:6px 8px;border-radius:6px;margin-bottom:6px;">⚠️ ${esc(savedWarn)}</div>` + h;
  }
  } catch (e) { logError('saved race setup check failed', e); }
  }
  const skip = alreadyConfirmed ? `race setup already confirmed — left as saved${savedWarn ? ' ⚠️ ' + savedWarn : ''}` : !rv ? 'no race setup could be computed' : !fills ? 'no fuel plan (track/driver data missing)' : !driverRiskRec ? 'no risk recommendation' : null;
  publishPlan('race', { form: 'formQual', submit: 'btnConfirmSettings', fields, skip, sig: planSig(fields), confirmed: alreadyConfirmed,
  problems: racePlanProblems({ laps: totalLaps, phases: analyze && analyze.raceProfile ? analyze.raceProfile.phases : [], fuel, fills, boosts, tyre, dryRate: fuel ? parseFloat(fuel.fuelPerLap) : 0, wetRatio: wetFuelRatio(trackName) }),
  summary: rv ? `setup FW${rv['Front Wing']} RW${rv['Rear Wing']} E${rv['Engine']} B${rv['Brakes']} G${rv['Gearbox']} S${rv['Suspension']}, stops ${fills ? fills.map((f) => `${f.fill}L@L${f.lap}`).join(' ') || 'none' : '?'}, boost ${boosts.join('/') || '—'}, risks ${driverRiskRec ? `${driverRiskRec.overtakeRisk}/${driverRiskRec.defendRisk}/${driverRiskRec.dryRisk}/${driverRiskRec.wetRisk}/${driverRiskRec.malfunctionRisk}` : '?'}` : '' });
  }

  body(h);
 wireDecisionBoard();

 // Setup copy button handlers - getText reads `setup` live (not captured at wire-time), so a
 // weather-driven recalculation via updateRaceSetupInPlace (which reassigns `setup`) is reflected.
 const setupCopyText = (session) => {
 const values = setup[session];
 return values ? `FW=${values['Front Wing']} RW=${values['Rear Wing']} E=${values['Engine']} B=${values['Brakes']} G=${values['Gearbox']} S=${values['Suspension']}` : '';
 };
 setTimeout(() => {
 wireCopyButton(document.getElementById('gpro-copy-race'), () => setupCopyText('Race'), null, '#059669');
 wireCopyButton(document.getElementById('gpro-copy-q1'), () => setupCopyText('Q1'), null, '#059669');
 wireCopyButton(document.getElementById('gpro-copy-q2'), () => setupCopyText('Q2'), null, '#059669');
 // Weather dropdown handlers - recalculate setup in-place (no reload)
   const updateRaceSetupInPlace = () => {
   const q1w = document.getElementById('gpro-q1-weather');
   const q2w = document.getElementById('gpro-q2-weather');
   const newQ1Wet = q1w ? q1w.value === '1' : false;
   const newQ2Wet = q2w ? q2w.value === '1' : false;
   setSessionWetManual('gpro_q1_wet', newQ1Wet);
   setSessionWetManual('gpro_q2_wet', newQ2Wet);
   // Re-scrape DOM widget for live rain state (don't rely solely on forecast for race wet)
   const liveDomTemps = scrapeSessionTempsFromDOM();
   const newRaceWet = (liveDomTemps && liveDomTemps.q2Rain !== null) ? plannedStartWet(liveDomTemps.q2Rain, rSegs[0], raceTrackName) : !!(analyze && analyze.segs[0].rainLikely);
  const newSetup = calcCarSetupSmart(q1Temp, q2Temp, raceTemp, newQ1Wet, newQ2Wet, dominantWet, setupTrackPower, raceTrackName, driver, car);
  if (newSetup) {
  setup = newSetup; // keep the Copy buttons in sync with what's actually shown after a weather change
  const setupTable = document.querySelector('[data-setup-table]');
  if (setupTable) {
   setupTable.innerHTML = mkSetupTableInner(newSetup, raceSetupColumns(newQ1Wet, newQ2Wet, dominantWet));
  // Re-attach event handlers to new dropdowns
  const newQ1w = document.getElementById('gpro-q1-weather');
  const newQ2w = document.getElementById('gpro-q2-weather');
  if (newQ1w) newQ1w.addEventListener('change', updateRaceSetupInPlace);
  if (newQ2w) newQ2w.addEventListener('change', updateRaceSetupInPlace);
  }
  // Rebuild mixed-condition note if present
  const mixedNote = document.querySelector('[data-mixed-weather-note]');
  if (mixedNote && analyze && analyze.raceProfile && analyze.raceProfile.type === 'mixed' && analyze.raceProfile.transitions.length > 0) {
   const wetSetupAlt = calcCarSetupSmart(q1Temp, q2Temp, raceTemp, newQ1Wet, newQ2Wet, true, setupTrackPower, raceTrackName, driver, car);
   const drySetupAlt = calcCarSetupSmart(q1Temp, q2Temp, raceTemp, newQ1Wet, newQ2Wet, false, setupTrackPower, raceTrackName, driver, car);
   const startIsWetAlt = newRaceWet;
   const altSetup2 = dominantWet ? (drySetupAlt && drySetupAlt.Race) : (wetSetupAlt && wetSetupAlt.Race);
   const altLabel2 = dominantWet ? 'DRY' : 'WET';
   const domLabel2 = dominantWet ? 'WET' : 'DRY';
   const t2 = analyze.raceProfile.transitions;
   const transDesc2 = t2.map(tr => `Lap ${tr.lap}: ${tr.from === 'dry' ? '☀→🌧' : '🌧→☀'}`).join(' → ');
   let noteHtml = `<div style="color:#3b82f6;font-weight:700;font-size:10px;">🌦️ Weather transitions: ${transDesc2}</div>`;
   if (altSetup2) {
   noteHtml += `<div style="color:#d1d5db;font-size:10px;margin-top:3px;">When conditions change, switch to ${altLabel2}: FW=${altSetup2['Front Wing']} RW=${altSetup2['Rear Wing']} E=${altSetup2['Engine']} B=${altSetup2['Brakes']} G=${altSetup2['Gearbox']} S=${altSetup2['Suspension']}</div>`;
   }
   noteHtml += `<div style="color:#9ca3af;font-size:9px;margin-top:2px;">Setup is optimised for the dominant ${domLabel2} conditions.${startIsWetAlt ? ' The race <b>starts</b> on rain — use rain tyres for the opening stint, then the table setup applies once dry.' : ''}</div>`;
   mixedNote.innerHTML = noteHtml;
  }
  }
  };
 const q1Weather = document.getElementById('gpro-q1-weather');
 const q2Weather = document.getElementById('gpro-q2-weather');
 if (q1Weather) q1Weather.addEventListener('change', updateRaceSetupInPlace);
 if (q2Weather) q2Weather.addEventListener('change', updateRaceSetupInPlace);
 }, 200);
 }

 // Driver feedback lookup filter (wired after render, data-q holds lowercased search text)
 const fbInput = document.getElementById('gpro-fb-filter');
 if (fbInput) {
 fbInput.addEventListener('input', () => {
 const q = fbInput.value.trim().toLowerCase();
 document.querySelectorAll('.gpro-fb-row').forEach(row => {
 row.style.display = (!q || (row.getAttribute('data-q') || '').includes(q)) ? '' : 'none';
 });
 });
 }



 // ============================================================
 // MULTI-RACE WEAR PLANNER
 // Projects car wear forward across the next N upcoming races using Per-track wear data.
 // Inspired by our multi-race wear projection tool ().
 // ============================================================
 function calcMultiRaceWearProjection(carData, driver, ctr, currentTrackName, numRaces) {
 if (!carData) return null;
 const races = numRaces || 4;
 const currentIdx = SEASON_RACE_LIST.findIndex(t => currentTrackName && currentTrackName.includes(t.name.split(' ')[0]));
 const upcoming = [];
 for (let i = currentIdx + 1; i < SEASON_RACE_LIST.length && upcoming.length < races; i++) {
 upcoming.push(SEASON_RACE_LIST[i]);
 }
 if (!upcoming.length) return null;

 const driverFactor = calcDriverWearFactor(driver);
 const projection = [];
 const runningWear = {};
 PART_NAMES.forEach((name, i) => { runningWear[name] = parseInt(carData[PART_WEAR_KEYS[i]]) || 0; });

 upcoming.forEach(race => {
 const trackName = race.name;
 const gappWear = lookupGappTrack(trackName, 'wearData');
 const levelFactors = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.gapp) ? GPRO_DATA.gapp.levelFactors : null;
 const raceLaps = race.laps || (TRACK_PROFILES[trackName] && TRACK_PROFILES[trackName].laps) || 60;
 const parts = PART_NAMES.map((name, i) => {
 const lvl = parseInt(carData[PART_LVL_KEYS[i]]) || 0;
 const startWear = runningWear[name];
 let raceWear;
 if (gappWear && levelFactors) {
 raceWear = gappWear.values[i] * Math.pow(levelFactors[Math.min(lvl, 9) - 1], ctr || 0) * driverFactor;
 } else {
 raceWear = ownPartRaceWear(name, driverFactor, ctr);
  }
  // A ×1.2/×1.5 "wear acceleration" for parts starting above 50%/70% wear was removed 2026-10-24:
  // unsourced, and contradicted by the S113 R3 Austin result - Underbody (52%) and Suspension (56%)
  // wore at the same observed/predicted ratio (0.73) as parts starting at 20-39%. It also made this
  // projection disagree with analyzeCar's single-race number for the very same race.
  const endWear = Math.min(100, startWear + raceWear);
  runningWear[name] = endWear;
  return { name, startWear: Math.round(startWear), endWear: Math.round(endWear), raceWear: Math.round(raceWear), willFail: endWear >= FAIL_LINE(), atRisk: endWear >= 85 };
 });
 const willFailCount = parts.filter(p => p.willFail).length;
 const atRiskCount = parts.filter(p => p.atRisk && !p.willFail).length;
 projection.push({ trackName, laps: raceLaps, parts, willFailCount, atRiskCount });
 });
 return projection;
 }

 // Merges a parseUpdateCarDOM reading into `car` (DOM is authoritative, incl. lower cash and 0%
 // wear - see the two bug notes below) and saves it as the car cache every page reads. Shared by
 // renderUpdateCar and the background refresh, so levels/wear/cash stay current without a visit.
 function cacheCarFromUpdateCar(domData, car) {
 if (domData.cash > 100 && car) car.cash = domData.cash;
 if (car) { car.updateLocked = !!domData.updateLocked; car.updateLockedRace = domData.updateLocked ? ((nextRaceInfo() || {}).key || null) : null; }

 // Merge DOM-parsed levels/wear with API data (DOM is authoritative). Real bug fixed 2026-08-13,
 // same class as the 2026-07-31 cash-merge fix: this used to gate on `dp.currentWear > 0` /
 // `dp.currentLevel > 0` before ever trusting the DOM reading - so a genuinely fresh part at a
 // real, correct 0% wear (confirmed live via a screenshot: brand-new L1 parts, "Don't replace"
 // across the board) could never overwrite a stale cached wear value from a previous race/season,
 // leaving the panel showing wildly wrong numbers (83%, 96%...) for a car that was actually
 // untouched. Now uses parseUpdateCarDOM's explicit `wearFound`/`levelFound` flags - a valid DOM
 // reading wins outright whenever we genuinely found one, exactly like the cash fix, regardless of
 // whether the value happens to be 0.
 if (car && domData.parts && domData.parts.length > 0) {
 domData.parts.forEach(dp => {
 const idx = PART_NAMES.indexOf(dp.name);
 if (idx >= 0) {
 if (dp.levelFound) car[PART_LVL_KEYS[idx]] = dp.currentLevel;
 if (dp.wearFound) car[PART_WEAR_KEYS[idx]] = dp.currentWear;
 }
 });
 // Also merge car character from DOM
 if (domData.carPower) car.carPower = domData.carPower;
 if (domData.carHandling) car.carHandl = domData.carHandling;
 if (domData.carAcceleration) car.carAccel = domData.carAcceleration;
 }

 // Cache car data for use on Q1/Race pages (API may not return levels/wear)
 if (car) {
 const cachedCar = {};
 PART_LVL_KEYS.forEach((k, i) => { cachedCar[k] = car[k] || 0; });
 PART_WEAR_KEYS.forEach((k, i) => { cachedCar[k] = car[k] || 0; });
 cachedCar.carPower = car.carPower || 0;
 cachedCar.carHandl = car.carHandl || 0;
 cachedCar.carAccel = car.carAccel || 0;
 cachedCar.cash = car.cash || 0;
 try { GM_setValue('gpro_cached_car', JSON.stringify(cachedCar)); } catch(e) {}
 // Real bug: this GM key (read by getCachedCarData()/mergeWithCachedCarData()) was the ONLY
 // place car data ever got cached - nothing ever wrote to the generic '/UpdateCar' stale slot
 // that getDataDomOnly('/UpdateCar') and the Home dashboard's freshness table read. So "Car Data"
 // showed Missing forever no matter how many times UpdateCar.asp/Qualify.asp were visited. Write
 // both so the two systems agree.
 setStaleData('/UpdateCar', cachedCar);
 }
 }

 // ============================================================
 // RENDER: UPDATE CAR
 // ============================================================
 function renderUpdateCar(car, trackData, driver, league) {
 const domData = parseUpdateCarDOM();
 // Now DOM-only for car data (no /UpdateCar API call - see init()'s updateCar branch): if the
 // page's own DOM parse found nothing AND there's no cached car object either, there's genuinely
 // no data to show - say so plainly instead of silently rendering an all-zero-parts analysis.
 const hasAnyCarData = (domData.parts && domData.parts.length > 0) || (car && PART_LVL_KEYS.some(k => car[k]));
 if (!hasAnyCarData) {
 body(mkRec('No car data found on this page yet. If this page just loaded, wait a moment and click Retry.', 'warn') +
 `<div style="margin-top:8px;"><button id="gpro-retry" style="background:#374151;color:#d1d5db;border:none;padding:5px 14px;border-radius:6px;cursor:pointer;font-size:12px;">Retry</button></div>`);
 setTimeout(() => { document.getElementById('gpro-retry')?.addEventListener('click', () => location.reload()); }, 100);
 return;
 }
 logDebug('API car levels:', PART_LVL_KEYS.map(k => `${k}=${car?.[k] ?? 'null'}`).join(', '));
 logDebug('API car wear:', PART_WEAR_KEYS.map(k => `${k}=${car?.[k] ?? 'null'}`).join(', '));
 logDebug('API car cash:', car?.cash ?? 'null', '| DOM cash:', domData.cash);
 logDebug('DOM parts:', domData.parts.map(p => `${p.name}: lvl=${p.currentLevel} wear=${p.currentWear}`).join(' | '));
 // Real bug fixed 2026-07-31: this only overwrote the cached/API cash figure when the fresh
 // DOM reading was GREATER than what was already cached - a heuristic meant to avoid clobbering
 // a real value with a failed-parse zero, but cash is a live balance that legitimately goes DOWN
 // whenever the user spends money. Once any purchase happened, domData.cash (fresh, lower, TRUE)
 // could never pass `> apiCash` (stale, higher, from before the purchase) - so the panel got
 // permanently stuck showing the old higher balance, persisting it back into the cache on every
 // subsequent visit (reported: panel showed $9,794,534 while the account was actually down to
 // $7,382,670). We're live on UpdateCar.asp right now, so a valid DOM reading is always the most
 // authoritative source available - it should simply win, not just when it happens to be bigger.
 cacheCarFromUpdateCar(domData, car);

 const ctrUpdateCar = getCtr();
 const analysis = analyzeCar(car, domData, trackData, driver, ctrUpdateCar, league);
 if (!analysis) { body(mkRec('No car data available', 'warn')); return; }

 let h = '';

 // Cash
 h += mkSection(`Cash (${analysis.league} league targets)`,
 mkRow('Available', `$${analysis.cash.toLocaleString()}`) +
 mkRow('After Recommendations', `$${analysis.projectedCash.toLocaleString()}`) +
 (analysis.leagueNotes ? `<div style="font-size:9px;color:#6b7280;margin-top:4px;">${analysis.leagueNotes}</div>` : '')
 );

 // Parts overview table with wear predictions
 if (trackData) {
 const trackName = trackData ? (trackData.name || trackData.trackName || 'Next Race') : '';
 const stData = lookupSeasonTrack(trackName);
 const wearCtx = stData ? `, ${analysis.trackWear} wear (${stData.wearIntensity}x intensity)` : `, ${analysis.trackWear} wear`;
 const tempCtx = stData ? ` | Avg temp: ${stData.avgTemp}C` : '';
 const ctrCtx = stData ? ` | CTR: +${stData.ctrGain}s/lap` : '';
 const hasCrossCheck = analysis.parts.some(p => p.gappRaceWear !== null);
 // One-line severity headline, matching our WearAdvisorService::headline()
 // concept () - a plain-language summary before the per-part table, not a
 // new wear calculation (uses the willFail/atRisk flags already computed above).
 const willFailCount = analysis.parts.filter(p => p.willFail).length;
 const atRiskCount = analysis.parts.filter(p => p.atRisk && !p.willFail).length;
 const headline = willFailCount > 0
 ? `${willFailCount} part${willFailCount === 1 ? '' : 's'} will not survive the race - ${willFailCount === 1 ? 'swap it' : 'swap them'}.`
 : atRiskCount > 0
 ? 'No mandatory swaps, but some parts will finish in the red.'
 : 'All parts will finish comfortably.';
 const headlineTone = willFailCount > 0 ? 'bad' : atRiskCount > 0 ? 'warn' : 'good';
 let tblPrefix = mkRec(headline, headlineTone);
 let tbl = `<table style="width:100%;border-collapse:collapse;font-size:9px;">`;
 tbl += `<tr style="color:#60a5fa;font-weight:700;"><td style="padding:2px 4px;">Part</td><td>Lvl</td><td>Wear</td><td>Remaining</td><td>End</td><td title="Performance loss (seconds/lap at current wear)">Perf</td><td title="Failure risk at current wear">Risk</td>${hasCrossCheck ? '<td title="own calibration cross-check end wear">End (own)</td>' : ''}<td>Target</td><td>Status</td></tr>`;
 analysis.parts.forEach(p => {
 const endColor = p.endWear >= 100 ? '#ef4444' : p.endWear >= 85 ? '#f59e0b' : '#10b981';
 const status = p.willFail ? 'FAIL' : p.atRisk ? 'risk' : 'ok';
 const statusColor = p.willFail ? '#ef4444' : p.atRisk ? '#f59e0b' : '#6b7280';
 const wearBar = `<span style="display:inline-block;width:30px;height:4px;background:#374151;border-radius:2px;overflow:hidden;vertical-align:middle;"><span style="display:block;height:100%;width:${Math.min(100, p.wear)}%;background:${p.remaining <= 30 ? '#ef4444' : '#10b981'};"></span></span>`;
 const ownEnd = p.gappRaceWear !== null ? Math.min(100, p.wear + p.ownTotalRaceWear) : null;
 // Performance loss (non-linear) and failure risk (exponential) from elite models
 const perfLoss = p.perfLoss !== undefined ? p.perfLoss : 0;
 const failRisk = p.failRisk !== undefined ? p.failRisk : 0;
 const perfColor = perfLoss >= 30 ? '#ef4444' : perfLoss >= 10 ? '#f59e0b' : '#6b7280';
 const riskColor = failRisk >= 40 ? '#ef4444' : failRisk >= 15 ? '#f59e0b' : '#6b7280';
 tbl += `<tr style="color:#d1d5db;"><td style="padding:2px 4px;">${p.name}</td><td>L${p.lvl}</td><td>${wearBar} ${Math.round(p.wear)}%</td><td>${Math.round(p.remaining)}%</td><td style="color:${endColor};font-weight:${p.willFail ? 700 : 400};">${Math.round(p.endWear)}%</td><td style="color:${perfColor};font-size:8px;">${perfLoss > 0 ? `+${perfLoss.toFixed(1)}s` : '-'}</td><td style="color:${riskColor};font-size:8px;">${failRisk > 0 ? `${failRisk}%` : '-'}</td>${hasCrossCheck ? `<td style="color:#9ca3af;">${ownEnd !== null ? Math.round(ownEnd) + '%' : '-'}</td>` : ''}<td>L${p.target}</td><td style="color:${statusColor};font-weight:${status === 'FAIL' ? 700 : 400};">${status}</td></tr>`;
 });
 tbl += `</table>`;
 h += mkSection(`${trackName} (${analysis.laps} laps${wearCtx}${tempCtx}${ctrCtx})`, tblPrefix + tbl +
 `<div style="font-size:8px;color:#6b7280;margin-top:3px;">End wear = current + estimated wear over ${analysis.laps} laps. FAIL = will break mid-race. Only one upgrade per race.${hasCrossCheck ? ' "End" uses gapp (track-specific); "(own)" is our calibration cross-check.' : ''}</div>`);
 } else {
 // No track data — show parts without predictions
 let tbl = `<table style="width:100%;border-collapse:collapse;font-size:9px;">`;
 tbl += `<tr style="color:#60a5fa;font-weight:700;"><td style="padding:2px 4px;">Part</td><td>Lvl</td><td>Wear</td><td>Remaining</td><td>Target</td></tr>`;
 analysis.parts.forEach(p => {
 tbl += `<tr style="color:#d1d5db;"><td style="padding:2px 4px;">${p.name}</td><td>L${p.lvl}</td><td>${Math.round(p.wear)}%</td><td>${Math.round(p.remaining)}%</td><td>L${p.target}</td></tr>`;
 });
 tbl += `</table>`;
 h += mkSection('Parts Overview', tbl);
 }

 // Recommendations - only ever for parts projected to FAIL this race (user rule, see analyzeCar).
 // Always rendered: with nothing failing it says so plainly instead of the section silently vanishing.
 {
 let recsHtml = failLineNote() + (analysis.recs.length ? '' : mkRec('No part is projected to break this race — no upgrade, replace or downgrade needed.', 'good'));
 analysis.recs.forEach(r => {
 const rc = r.color === '#ef4444' ? 'bad' : r.color === '#f59e0b' ? 'warn' : 'info';
 let text = `<strong>${r.part.name}</strong> (L${r.part.lvl}, ${Math.round(r.part.wear)}% wear / ${Math.round(r.part.remaining)}% remaining): ${r.verdict}`;
 if (r.verdict === 'CRITICAL') {
 text += `<br><span style="font-size:10px;color:#ef4444;">${r.detail}</span>`;
 } else if (r.verdict === 'UPGRADE' || r.verdict === 'REPLACE') {
 text += `<br><span style="font-size:10px;">${r.detail}</span>`;
 text += `<br><span style="font-size:10px;color:#6b7280;">Cash after: $${r.remainingCash.toLocaleString()}</span>`;
 if (r.phaAlignment) text += `<br><span style="font-size:10px;color:#60a5fa;">🎯 ${r.phaAlignment}</span>`;
 } else if (r.verdict === 'DOWNGRADE') {
 text += `<br><span style="font-size:10px;color:#f59e0b;">${r.detail}</span>`;
 text += `<br><span style="font-size:10px;color:#6b7280;">⚠ Loses performance — free option to survive race</span>`;
 }
 recsHtml += mkRec(text, rc);
 });
  const wearCal = partWearCalibration();
  recsHtml += `<div style="font-size:9px;color:#6b7280;margin-top:4px;">Wear model: GAPP${wearCal.active ? ` × your race-log calibration (${wearCal.races} dry races, measured ${wearCal.avg != null ? wearCal.avg.toFixed(2) : '?'}×${wearCal.races < MIN_WEAR_CAL_RACES ? ` - learning ${wearCal.races}/${MIN_WEAR_CAL_RACES}, applying ${Math.round(100 * wearCal.races / MIN_WEAR_CAL_RACES)}% of it` : ''})` : ' (no dry race with wear data logged yet - visit each Race Analysis page after the race to log it)'}.</div>`;
  // Effective car level from total P/H/A (experienced-manager rule of thumb, via the user
  // 2026-10-27): an all-L1 car has 13 each of P/H/A, and every +39 CCP (testing included) is
  // worth one more car level - so level = (P+H+A)/39.
  const phaSum = ['carPower', 'carHandl', 'carAccel'].map(k => parseInt(car[k])).filter(v => v > 0);
  if (phaSum.length === 3) {
  const tot = phaSum.reduce((a, b) => a + b, 0);
  recsHtml += `<div style="font-size:9px;color:#6b7280;">Car P/H/A ${phaSum.join('/')} = ${tot} → effective car level ≈ ${(tot / 39).toFixed(1)} (all-L1 car = 13/13/13; each +39 CCP from testing ≈ one extra level - community rule of thumb).</div>`;
  }
  h += mkSection('Recommendations', recsHtml);
  // Autopilot / "Fill this page's form": only the failing-part actions above (same rule as the
  // advisor). Options are picked by their text - their values are relative steps.
  {
  const fields = {};
  let cost = 0;
  const unfixable = [], carProblems = [];
  const carMaxLvl = (D.carTargets && D.carTargets[league] && D.carTargets[league].maxLevel) || 9;
  analysis.recs.forEach((r) => {
  const idx = PART_NAMES.indexOf(r.part.name);
  if (idx < 0) return;
  if ((r.verdict === 'REPLACE' || r.verdict === 'UPGRADE') && carMaxLvl && r.newLvl > carMaxLvl) carProblems.push(`${r.part.name} to L${r.newLvl} is above the ${league || 'league'} max L${carMaxLvl}`);
  if (r.verdict === 'REPLACE' || r.verdict === 'UPGRADE') { fields[BUY_SELECTS[idx]] = { text: `Replace with level ${r.newLvl}` }; cost += r.cost || 0; }
  else if (r.verdict === 'DOWNGRADE') fields[BUY_SELECTS[idx]] = { text: `Downgrade to level ${r.newLvl}` };
  else unfixable.push(r.part.name);
  });
  const cashNow = (car && car.cash) || 0;
  const updLocked = /already updated your car/i.test(document.body ? document.body.textContent : '');
  const skip = updLocked ? 'GPRO allows one car update per race - already used' : !analysis.recs.length ? 'no part will break this race'
  : !Object.keys(fields).length ? `${unfixable.join(', ')} will break but no affordable option — yours to decide`
  : cost && cashNow - cost < PILOT_CASH_RESERVE ? `needs $${cost.toLocaleString()}, which would leave less than the $${(PILOT_CASH_RESERVE / 1e6).toFixed(0)}M reserve` : null;
  if (cost && cashNow - cost < PILOT_CASH_RESERVE && !skip) carProblems.push('spend would cut into the cash reserve');
  publishPlan('car', { form: 'UpdateCar', submit: 'btnUpdateCar', fields, skip, sig: planSig(fields), problems: carProblems, locked: updLocked,
  summary: Object.keys(fields).map((k) => `${PART_NAMES[BUY_SELECTS.indexOf(k)]}: ${fields[k].text}`).join(', ') + (cost ? ` ($${cost.toLocaleString()})` : '') + (unfixable.length ? ` — ${unfixable.join(', ')} still at risk` : '') });
  }
  // Summary of parts not needing action
  const okParts = analysis.parts.filter(p => !analysis.recs.find(r => r.part.name === p.name) && !(analysis.infoOnly || []).find(i => i.name === p.name));
  if (okParts.length > 0) {
  h += `<div style="font-size:9px;color:#6b7280;margin-top:4px;">${okParts.length} parts OK (no action needed): ${okParts.map(p => p.name).join(', ')}</div>`;
  }
  // Watch list: parts that finish this race but are low on remaining life - informational only,
  // never a spend (user rule: only recommend when a part will break). Parts that are merely below
  // the league target collapse into ONE line: on an all-L1 Rookie car every part is below target,
  // and listing all 11 individually was pure noise (Austin S113 R3 harness run).
  const watch = (analysis.infoOnly || []).filter(p => p.critical || p.flagged || p.atRisk);
  const belowTargetOnly = (analysis.infoOnly || []).filter(p => !(p.critical || p.flagged || p.atRisk));
  if (watch.length || belowTargetOnly.length) {
  let infoHtml = '';
  if (watch.length) {
  infoHtml += '<div style="font-size:9px;color:#9ca3af;">Watch list — these finish this race, so no action now. Plan for them over the next few races:</div>';
  watch.forEach(p => {
  const why = p.atRisk ? `ends ~${Math.round(p.endWear)}% worn` : `only ${Math.round(p.remaining)}% left`;
  infoHtml += `<div style="font-size:9px;color:#9ca3af;padding:2px 0;">${p.name} — ${why}</div>`;
  });
  }
  if (belowTargetOnly.length) {
  infoHtml += `<div style="font-size:9px;color:#6b7280;padding-top:${watch.length ? 4 : 0}px;">Below the ${esc(analysis.league)} target level (no action needed this race): ${belowTargetOnly.map(p => `${p.name} L${p.lvl}→L${p.target}`).join(', ')}.</div>`;
  }
  h += `<div style="margin-top:6px;padding:6px 8px;background:#1e293b;border-radius:4px;border-left:3px solid #3b82f6;">${infoHtml}</div>`;
  }
 h += `<div style="font-size:9px;color:#6b7280;margin-top:2px;">Wear projections: ${lookupGappTrack(trackData ? (trackData.name || trackData.trackName || '') : '', 'wearData') ? 'track-specific (per-track)' : 'generic (own Montreal-calibrated fallback)'}${driver ? '' : ' (driver data unavailable, using default wear-reduction factor)'}</div>`;
 }

 // PHA contribution reference table (our Cockpit README, ,
 // flags this as a useful one-click reference). D.phaContrib was GAPP-verified
 // (internal formulas data.py profileFactors, checked 2026-07-17) but never actually
 // rendered anywhere until now - found sitting unused while researching the testing-decay TODO.
 if (D.phaContrib) {
 let phaTbl = `<table style="width:100%;border-collapse:collapse;font-size:9px;">`;
 phaTbl += `<tr style="color:#60a5fa;font-weight:700;"><td style="padding:2px 4px;">Part</td><td>Power</td><td>Handling</td><td>Accel</td></tr>`;
 PART_NAMES.forEach(name => {
 const c = D.phaContrib[name];
 if (!c) return;
 phaTbl += `<tr style="color:#d1d5db;"><td style="padding:2px 4px;">${name}</td><td style="text-align:center;color:#ef4444;">${c.power}</td><td style="text-align:center;color:#3b82f6;">${c.handling}</td><td style="text-align:center;color:#f59e0b;">${c.accel}</td></tr>`;
 });
 phaTbl += `</table>`;
 h += `<details style="margin-top:8px;"><summary style="cursor:pointer;color:#60a5fa;font-size:11px;font-weight:700;padding:4px 0;">PHA Contribution per Level (reference)</summary>${phaTbl}<div style="font-size:8px;color:#6b7280;margin-top:3px;">How much Power/Handling/Acceleration each part gains per level upgraded. Verified.</div></details>`;
 }

  // === MULTI-RACE WEAR PLANNER ===
 // Projects car wear forward across the next 4 upcoming races, inspired by our
 // multi-race wear projection (). Uses Per-track wear data when
 // available, falls back to own calibration. Each race chains from the previous one's end wear.
 const currentTrackName = trackData ? (trackData.name || trackData.trackName) : '';
 const projection = calcMultiRaceWearProjection(car, driver, ctrUpdateCar, currentTrackName, 4);
 if (projection && projection.length) {
 let mpTbl = `<table style="width:100%;border-collapse:collapse;font-size:9px;">`;
 mpTbl += `<tr style="color:#60a5fa;font-weight:700;"><td style="padding:2px 4px;">Part</td>`;
 projection.forEach(p => { mpTbl += `<td style="text-align:center;">${p.trackName.split(' ')[0]}<br><span style="font-size:8px;color:#6b7280;">${p.laps}L</span></td>`; });
 mpTbl += `</tr>`;
 PART_NAMES.forEach(name => {
 mpTbl += `<tr style="color:#d1d5db;"><td style="padding:2px 4px;">${name}</td>`;
 projection.forEach(p => {
 const pp = p.parts.find(x => x.name === name);
 if (!pp) { mpTbl += `<td style="text-align:center;">-</td>`; return; }
 const color = pp.willFail ? '#ef4444' : pp.atRisk ? '#f59e0b' : '#10b981';
 mpTbl += `<td style="text-align:center;color:${color};font-weight:${pp.willFail ? 700 : 400};">${pp.startWear}%→${pp.endWear}%${pp.willFail ? ' ❌' : pp.atRisk ? ' ⚠' : ''}</td>`;
 });
 mpTbl += `</tr>`;
 });
 mpTbl += `</table>`;
 const anyFail = projection.some(p => p.willFailCount > 0);
 const anyRisk = projection.some(p => p.atRiskCount > 0);
 const tone = anyFail ? 'bad' : anyRisk ? 'warn' : 'good';
 const headline = anyFail
 ? `${projection.filter(p => p.willFailCount > 0).map(p => p.trackName.split(' ')[0]).join(', ')}: parts will fail`
 : anyRisk ? 'Parts finish in the red at some tracks' : 'All parts survive the next ' + projection.length + ' races comfortably';
 h += mkSection('Multi-Race Wear Projection (next ' + projection.length + ')', mkRec(headline, tone) + mpTbl +
 `<div style="font-size:8px;color:#6b7280;margin-top:3px;">Track-specific wear data when available; own calibration fallback otherwise. Chains forward from current wear. ❌ = fails mid-race, ⚠ = ends above 85%.</div>`);
 }



  // Car PHA display (power/handling/acceleration from part levels)
  if (car) {
  const carPower = parseInt(car.carPower) || 0;
  const carHandl = parseInt(car.carHandl) || 0;
  const carAccel = parseInt(car.carAccel) || 0;
  const phaHtml = `<div style="display:flex;gap:12px;flex-wrap:wrap;">
   <div style="flex:1;min-width:80px;text-align:center;padding:6px;background:#1e293b;border-radius:6px;">
   <div style="font-size:9px;color:#6b7280;">Power</div>
   <div style="font-size:16px;font-weight:700;color:#ef4444;">${carPower}</div></div>
   <div style="flex:1;min-width:80px;text-align:center;padding:6px;background:#1e293b;border-radius:6px;">
   <div style="font-size:9px;color:#6b7280;">Handling</div>
   <div style="font-size:16px;font-weight:700;color:#3b82f6;">${carHandl}</div></div>
   <div style="flex:1;min-width:80px;text-align:center;padding:6px;background:#1e293b;border-radius:6px;">
   <div style="font-size:9px;color:#6b7280;">Acceleration</div>
   <div style="font-size:16px;font-weight:700;color:#10b981;">${carAccel}</div></div></div>`;
  h += mkSection('Car PHA', phaHtml + `<span style="font-size:9px;color:#6b7280;">Power=Chassis+Engine+FW+RW, Handling=UB+Sidepods+Cooling+GB, Accel=Brakes+Susp+Elec. Track-match matters for setup.</span>`);
  }

  // Upcoming Track PHA Requirements. Prefers currentSeasonPHA (this account's actual current
  // calendar, added 2026-08-13) over the legacy seasonPHA (Season 111 - a different, unmatched
  // track list kept only for historical record - see gpro-data.js).
  const upcomingPHA = (typeof GPRO_DATA !== 'undefined') && (GPRO_DATA.currentSeasonPHA || GPRO_DATA.seasonPHA);
  if (car && upcomingPHA) {
  const carPower = parseInt(car.carPower) || 0;
  const carHandl = parseInt(car.carHandl) || 0;
  const carAccel = parseInt(car.carAccel) || 0;
  let phaHtml = '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:9px;">';
  phaHtml += '<tr style="color:#60a5fa;font-weight:700;"><td style="padding:2px;">Track</td><td style="text-align:center;">Need P</td><td style="text-align:center;">Need H</td><td style="text-align:center;">Need A</td><td style="text-align:center;">Your P</td><td style="text-align:center;">Your H</td><td style="text-align:center;">Your A</td><td style="text-align:center;">Best Match</td></tr>';
  upcomingPHA.slice(0, 5).forEach(t => {
   const match = carPower >= t.power && carHandl >= t.handling && carAccel >= t.accel;
   const trackBest = t.power >= t.handling && t.power >= t.accel ? 'Power' : t.handling >= t.accel ? 'Handling' : 'Acceleration';
   phaHtml += `<tr style="${match ? 'background:rgba(16,185,129,0.08);' : ''}"><td style="padding:2px;color:#d1d5db;">R${t.race} ${t.track}</td><td style="text-align:center;color:${carPower >= t.power ? '#10b981' : '#ef4444'};">${t.power}</td><td style="text-align:center;color:${carHandl >= t.handling ? '#10b981' : '#ef4444'};">${t.handling}</td><td style="text-align:center;color:${carAccel >= t.accel ? '#10b981' : '#ef4444'};">${t.accel}</td><td style="text-align:center;color:#9ca3af;">${carPower}</td><td style="text-align:center;color:#9ca3af;">${carHandl}</td><td style="text-align:center;color:#9ca3af;">${carAccel}</td><td style="text-align:center;color:#60a5fa;font-size:8px;">${trackBest}</td></tr>`;
  });
  phaHtml += '</table></div>';
  h += mkSection('Upcoming Track PHA Requirements', phaHtml + `<span style="font-size:9px;color:#6b7280;">Green = your car meets the track requirement. Red = deficit. Consider upgrading parts that feed the track's dominant attribute.</span>`);
  }

  // Happy Range display (driver's acceptable wear range)
  if (driver) {
  const hr = calcHappyRange(driver);
  if (hr) {
  const hrHtml = `<div style="display:flex;gap:4px;flex-wrap:wrap;">
   ${Object.entries(hr).map(([part, range]) => `<div style="padding:3px 6px;background:#1e293b;border-radius:4px;font-size:9px;"><span style="color:#9ca3af;">${part}:</span> <span style="color:${range > 100 ? '#ef4444' : '#10b981'};">±${range}</span></div>`).join('')}
   </div>`;
  h += mkSection('Driver Happy Range', hrHtml + `<span style="font-size:9px;color:#6b7280;">Parts within ±${hr['Front Wing'] || '?'} of ideal are "happy" — driver notices smaller changes. Based on Exp=${driver.experience || '?'} + TechInsight=${driver.techInsight || '?'}. Keep parts in this range.</span>`);
  }
  }

  // Test Points preview for next race
 const trackName = trackData ? (trackData.trackName || trackData.name || '') : '';
  if (trackData && car) {
  const tp = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.calculatorFormulas) ? GPRO_DATA.calculatorFormulas.testPointsPerLap : null;
  if (tp) {
  const raceLaps = parseInt(trackData.laps) || 60;
  const parts = ['Chassis','Engine','Front Wing','Rear Wing','Underbody','Sidepods','Cooling','Gearbox','Brakes','Suspension','Electronics'];
  const tpKeys = ['chassis','engine','fw','rw','ub','sidepods','cooling','gb','brakes','susp','elec'];
  let tpHtml = '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:9px;">';
  tpHtml += '<tr style="color:#60a5fa;font-weight:700;"><td style="padding:2px;">Part</td><td style="text-align:center;">Lvl</td><td style="text-align:center;">Pts/Lap</td><td style="text-align:center;">Total</td></tr>';
  let totalPts = 0;
  parts.forEach((part, i) => {
   const lvl = parseInt(car[PART_LVL_KEYS[i]]) || 0;
   const ptsPerLap = tp[tpKeys[i]] || 0;
   const total = +(ptsPerLap * raceLaps).toFixed(1);
   totalPts += total;
   tpHtml += `<tr><td style="padding:2px;color:#d1d5db;">${part}</td><td style="text-align:center;color:#9ca3af;">L${lvl}</td><td style="text-align:center;color:#9ca3af;">${ptsPerLap}</td><td style="text-align:center;color:#60a5fa;font-weight:600;">${total}</td></tr>`;
  });
  tpHtml += `<tr style="border-top:1px solid #374151;"><td style="padding:2px;color:#f9fafb;font-weight:600;">Total</td><td></td><td></td><td style="text-align:center;color:#60a5fa;font-weight:700;">${totalPts.toFixed(1)}</td></tr>`;
  tpHtml += '</table></div>';
  h += mkSection(`Test Points Preview (${raceLaps} laps)`, tpHtml + `<span style="font-size:9px;color:#6b7280;">Estimated test points from this race (${trackName}). Points scale linearly with laps. Higher-level parts gain more per lap.</span>`);
  }
  }

  // Upgrade Cost breakdown (from gproanalyzer.info/carcosts.php)
  if (analysis && analysis.recs.length > 0) {
  const upgradeParts = analysis.recs.filter(r => r.verdict === 'UPGRADE' && r.cost > 0);
  if (upgradeParts.length > 0) {
  let costHtml = '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:9px;">';
  costHtml += '<tr style="color:#60a5fa;font-weight:700;"><td style="padding:2px;">Part</td><td style="text-align:center;">Level</td><td style="text-align:center;">Cost</td><td style="text-align:center;">% of Cash</td></tr>';
  let totalCost = 0;
  const cash = car ? (parseInt(car.cash) || 0) : 0;
  upgradeParts.forEach(r => {
   const cost = r.cost || 0;
   totalCost += cost;
   const pct = cash > 0 ? ((cost / cash) * 100).toFixed(1) : '?';
   const lvl = parseInt(r.part && r.part.lvl) || 0;
   costHtml += `<tr><td style="padding:2px;color:#d1d5db;">${r.part.name}</td><td style="text-align:center;color:#9ca3af;">L${lvl}→L${lvl+1}</td><td style="text-align:center;color:#f59e0b;font-weight:600;">$${(cost/1e6).toFixed(2)}M</td><td style="text-align:center;color:#ef4444;">${pct}%</td></tr>`;
  });
  costHtml += `<tr style="border-top:1px solid #374151;"><td style="padding:2px;color:#f9fafb;font-weight:600;">Total</td><td></td><td style="text-align:center;color:#f59e0b;font-weight:700;">$${(totalCost/1e6).toFixed(2)}M</td><td style="text-align:center;color:${cash > totalCost ? '#10b981' : '#ef4444'};">${cash > totalCost ? 'Affordable' : 'Over budget'}</td></tr>`;
  costHtml += '</table></div>';
  h += mkSection('Upgrade Cost Breakdown', costHtml);
  }
  }

  // Note
  h += mkSection('Rules', mkRec('One car update per race. Debt = relegation. Recommendations never cross $0.', 'info'));

   body(h);
  }

 // ============================================================
 // SETTINGS MODAL
 // ============================================================
  function showSettingsModal() {
  const old = document.getElementById('gpro-settings-modal');
  if (old) old.remove();
  const d = document.createElement('div');
  d.id = 'gpro-settings-modal';
  d.setAttribute('style', 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.85);z-index:999999;display:flex;justify-content:center;align-items:center;font-family:system-ui,-apple-system,sans-serif;');
   d.innerHTML = `<div style="background:#111827;border-radius:12px;padding:24px;width:440px;max-width:92%;box-shadow:0 8px 32px rgba(0,0,0,0.6);color:#e5e7eb;">
  <h2 style="color:#60a5fa;margin:0 0 8px;font-size:18px;font-weight:700;">GPRO Strategy Tool</h2>
  <p style="color:#9ca3af;font-size:12px;margin:4px 0 12px;">All recommendations are computed from data read off GPRO's own pages. CTR (clear track risk) is auto-detected from the Race page when set.</p>
  <label style="display:block;color:#9ca3af;font-size:12px;margin:10px 0 4px;">Driver offer aggressiveness:</label>
  <select id="gpro-bid-strategy" style="width:100%;background:#1f2937;color:#e5e7eb;border:1px solid #374151;border-radius:6px;padding:8px;font-size:13px;">
  <option value="value">Value — lowball ~50% of his ask (risks losing the driver)</option>
  <option value="balanced" selected>Balanced — fair, budget-friendly (~100–125%)</option>
  <option value="aggressive">Aggressive — ~200% of his ask (must-win)</option>
  </select>
  <label style="display:block;color:#9ca3af;font-size:12px;margin:10px 0 4px;">Driver market priority (what Fit rewards):</label>
  <select id="gpro-market-mode" style="width:100%;background:#1f2937;color:#e5e7eb;border:1px solid #374151;border-radius:6px;padding:8px;font-size:13px;">
  <option value="balanced">Balanced - stay up first, then ceiling, then cash (0.5 / 0.3 / 0.2)</option>
  <option value="now">Win now - current pace dominates (0.7 / 0.15 / 0.15)</option>
  <option value="future">Build future - talent + youth dominate (0.25 / 0.55 / 0.2)</option>
  </select>
  <div style="display:flex;gap:8px;margin-top:14px;">
  <button id="gpro-settings-ok" style="background:#2563eb;color:#fff;border:none;padding:8px 20px;border-radius:6px;cursor:pointer;font-weight:600;font-size:13px;">OK</button>
  </div>
  </div>`;
  document.body.appendChild(d);
  try { document.getElementById('gpro-bid-strategy').value = GM_getValue('gpro_bid_strategy', 'balanced'); } catch (e) {}
  try { document.getElementById('gpro-market-mode').value = GM_getValue('gpro_market_score_mode', 'balanced'); } catch (e) {}
  document.getElementById('gpro-market-mode').onchange = () => { try { GM_setValue('gpro_market_score_mode', document.getElementById('gpro-market-mode').value); } catch (e) {} };
  document.getElementById('gpro-bid-strategy').onchange = () => { try { GM_setValue('gpro_bid_strategy', document.getElementById('gpro-bid-strategy').value); } catch (e) {} };
  document.getElementById('gpro-settings-ok').onclick = () => d.remove();
  }

 // ============================================================
 // RENDER: HOMEPAGE (gpro.asp) - DATA STATUS DASHBOARD
 // ============================================================
 // Fetches all API endpoints and shows a live data status overview
 // with an "Update All" button for a single-click refresh.
 async function renderHome(forceBackground) {
 body(`<div style="${ST.loading}">Fetching all data...</div>`);

 // volatility: 'session' = genuinely time-sensitive (weather forecasts drift day to day, testing
 // stints happen repeatedly) - age-based "Stale" still means something real here.
 // 'event' = only ever changes when a specific in-game action happens (driver/staff training,
 // facility upgrade, car part purchase, signing a new driver/TD/supplier, wear accumulating over
 // a completed race) - elapsed time alone tells you nothing, since nothing changes between races
 // just by waiting. Age-decaying these to "Stale" was actively misleading: a driver profile
 // captured 3 days ago is exactly as correct as one captured 3 minutes ago, right up until the
 // user actually trains that driver - at which point it's revisiting the source page (which
 // recaptures automatically) that matters, not the clock.
 const endpoints = {
 practice: { ep: '/Practice', label: 'Practice / Weather', icon: '🌤️', visit: 'Qualify.asp, Qualify2.asp, or RaceSetup.asp', volatility: 'session' },
 track: { ep: '/TrackProfile', label: 'Track Profile', icon: '🏁', visit: 'TrackDetails.asp', volatility: 'event' },
 driver: { ep: '/DriProfile', label: 'Driver Profile', icon: '👤', visit: 'DriverProfile.asp', volatility: 'event' },
 car: { ep: '/UpdateCar', label: 'Car Data (Wear/Levels)', icon: '🏎️', visit: 'Qualify.asp, Qualify2.asp, or UpdateCar.asp', volatility: 'event' },
 testing: { ep: '/Testing', label: 'Testing / Fuel Data', icon: '🧪', visit: 'Testing.asp', volatility: 'session' },
 suppliers: { ep: '/TyreSuppliers', label: 'Tyre Suppliers', icon: '🛞', visit: 'Suppliers.asp', volatility: 'event' },
  staff: { ep: '/StaffAndFacilities', label: 'Staff / Facilities', icon: '👷', visit: 'StaffAndFacilities.asp', volatility: 'event' },
  finance: { ep: '/NegOverview', label: 'Finance / Sponsors', icon: '💰', visit: 'NegotiationsOverview.asp', volatility: 'event' },
  };

 let data = {};
 let errors = {};
 const startTime = Date.now();

 // Refresh the cached cash figure straight off this page's own "Money:" row every time it loads -
 // gpro.asp is visited far more often than UpdateCar.asp, so this is the highest-frequency point
 // to keep getCachedCarData().cash correct (see parseHomeMoneyDOM/updateCachedCash).
 updateCachedCash(parseHomeMoneyDOM());
 // Driver contract (races left / salary) from the same office block - see driverContractWarningHtml.
 updateCachedDriverContract(parseHomeDriverContract());
 // Standings for the relegation-safety line: one Standings.asp fetch at most every 6 h (positions
 // only change after races). The autopilot also captures it on every run; this keeps the line alive
 // for users who never enable the autopilot.
 try {
   const lastStd = GM_getValue('gpro_standings_at', 0) || 0;
   if (Date.now() - lastStd > 6 * 3600e3) {
     captureStandings(document).then(() => { try { GM_setValue('gpro_standings_at', Date.now()); } catch (e) {} }).catch((e) => logError('standings capture', e.message));
   }
 } catch (e) {}

 try {
 // DOM-only for every endpoint (the API client is gone since v6.28.2). This dashboard used to spend
 // up to 7 real API calls just to show a status table on every single visit to gpro.asp, the
 // most-visited page every race - now it only ever reports what's already been DOM-captured
 // (live parse when the current page happens to supply it, otherwise the DOM-fed stale cache
 // from runPassiveCapture/backgroundCaptureAuxPages), same data, zero budget cost. "Missing"
 // rows below mean "visit that page once" rather than "the API is down".
 const domParsers = { practice: buildLivePracticeDOM, testing: parseTestingDOM, car: parseQualifyCarDOM };
 const keys = Object.keys(endpoints);
 const results = await Promise.allSettled(
 keys.map(key => {
 const fetcher = Promise.resolve(getDataDomOnly(endpoints[key].ep, domParsers[key]));
 return fetcher.then(d => { data[key] = d; return d; });
 })
 );
 results.forEach((r, i) => { if (r.status === 'rejected') errors[keys[i]] = r.reason && r.reason.message || 'Unknown error'; });

 // Build status panel - styled as a "Data Freshness" table (label / last-updated / pill status)
 // rather than a flat icon list, so it's readable at a glance instead of needing to parse
 // per-row colored dots and inline error text.
 let h = '';
 const freshRows = Object.entries(endpoints).map(([key, cfg]) => {
 const d = data[key];
 const stale = d && d.__stale;
 const ok = d && !d.loggedOut;
 const time = stale ? d.__staleTime : (ok ? Date.now() : null);
 const ageMs = time ? Date.now() - time : Infinity;
 // "Fresh" (green) covers both a live fetch this load AND a stale-fallback that's still
 // recent (e.g. a background DOM capture that ran minutes ago) - only genuinely old fallback
 // data or a total miss gets flagged.
 let statusLabel, statusColor, statusBg;
 if (!ok) { statusLabel = 'Missing'; statusColor = '#ef4444'; statusBg = 'rgba(239,68,68,0.12)'; }
 else if (cfg.volatility === 'event') {
 // No age decay - this only changes on a real in-game action, not by the clock ticking.
 statusLabel = 'Captured'; statusColor = '#10b981'; statusBg = 'rgba(16,185,129,0.12)';
 } else if (ageMs <= 2 * 3600 * 1000) { statusLabel = 'Fresh'; statusColor = '#10b981'; statusBg = 'rgba(16,185,129,0.12)'; }
 else { statusLabel = 'Stale'; statusColor = '#f59e0b'; statusBg = 'rgba(245,158,11,0.12)'; }
 const reason = !ok ? (errors[key] || (cfg.visit ? `No data captured yet - visit ${cfg.visit} once` : null)) : (stale && cfg.volatility !== 'event' ? d.__staleReason : null);
 return `<tr>
 <td style="padding:6px 4px;color:#d1d5db;font-size:11px;white-space:nowrap;">${cfg.icon} ${cfg.label}</td>
 <td style="padding:6px 4px;color:#6b7280;font-size:10px;white-space:nowrap;">${time ? formatRelativeTime(time) : '—'}</td>
 <td style="padding:6px 4px;text-align:right;"><span style="display:inline-block;padding:2px 10px;border-radius:999px;background:${statusBg};color:${statusColor};font-size:10px;font-weight:700;">${statusLabel}</span></td>
 </tr>${reason ? `<tr><td colspan="3" style="padding:0 4px 6px;font-size:9px;color:#6b7280;">${reason}</td></tr>` : ''}`;
 }).join('');
 h += driverContractWarningHtml();
 h += mkSection('Data Freshness',
 `<div style="font-size:10px;color:#9ca3af;margin-bottom:8px;">Fetched ${Object.keys(data).length}/${Object.keys(endpoints).length} endpoints in ${Date.now() - startTime}ms</div>` +
 `<div style="font-size:9px;color:#6b7280;margin-bottom:6px;">"Captured" rows (Track/Driver/Office/Car/Suppliers/Staff) don't age by the clock - they only change when you train, upgrade, sign, or the wear from a race lands, not by waiting. "Fresh"/"Stale" (Weather, Testing) are genuinely time-sensitive and do decay.</div>` +
 `<table style="width:100%;border-collapse:collapse;">
 <thead><tr style="border-bottom:1px solid #1f2937;">
 <th style="text-align:left;padding:4px;font-size:9px;color:#6b7280;text-transform:uppercase;letter-spacing:0.5px;">Data</th>
 <th style="text-align:left;padding:4px;font-size:9px;color:#6b7280;text-transform:uppercase;letter-spacing:0.5px;">Last Updated</th>
 <th style="text-align:right;padding:4px;font-size:9px;color:#6b7280;text-transform:uppercase;letter-spacing:0.5px;">Status</th>
 </tr></thead>
 <tbody>${freshRows}</tbody>
 </table>` +
 `<div id="gpro-bg-capture-status" style="font-size:9px;color:#6b7280;margin-top:6px;">🔄 Refreshing Driver/Track/Supplier data in the background...</div>`
 );

 // "Data Updated" section removed 2026-08-13 (explicit user request: "why data updated part
 // since I can see the freshness above") - it duplicated the "Data Freshness" table above
 // (same X/Y source count, plus a render-time timestamp that isn't per-source freshness info)
 // without adding anything the detailed table didn't already show.

 h += mkSurvivalSection(String(((getStaleData('/Menu') || {}).data || {}).group || '').split(' - ')[0].trim());
 h += mkSeasonMoneyPlan(String(((getStaleData('/Menu') || {}).data || {}).group || '').split(' - ')[0].trim());
 try { h += engineLearningHtml(); } catch (e) { logError('learning status failed', e); }

 // Upgrade the button section
 h += `<div style="margin-top:10px;">`;
 h += `<button id="gpro-update-all" style="width:100%;background:linear-gradient(135deg,#2563eb,#1d4ed8);color:#fff;border:none;padding:8px;border-radius:6px;cursor:pointer;font-weight:700;font-size:12px;letter-spacing:0.3px;">🔄 Update All Data</button>`;
 h += `</div>`;

 body(h);

 // Background-fetch DriverProfile.asp/TrackDetails.asp/Suppliers.asp/StaffAndFacilities.asp/
 // Qualify.asp (no navigation) so their DOM-scraped fallback data stays fresh without the user
 // manually visiting those pages. Throttled to once per 30 min (bypassed by an explicit "Update
 // All Data" click) - these are real HTTP requests too, and simply landing on gpro.asp repeatedly
 // shouldn't silently re-fire 5 of them every time.
 const lastBgCapture = parseInt(GM_getValue('gpro_bg_capture_last', '0')) || 0;
 const bgCaptureDue = forceBackground || (Date.now() - lastBgCapture > 30 * 60 * 1000);
 const bgStatusEl = document.getElementById('gpro-bg-capture-status');
 if (bgCaptureDue) {
 GM_setValue('gpro_bg_capture_last', String(Date.now()));
 backgroundCaptureAuxPages().then((r) => {
 const el = document.getElementById('gpro-bg-capture-status');
 if (!el) return;
 const parts = [
 r.driver ? 'Driver ✅' : 'Driver ❌',
 r.track ? 'Track ✅' : 'Track ❌',
 r.suppliers ? 'Suppliers ✅' : 'Suppliers ❌',
 r.staff ? 'Staff ✅' : 'Staff ❌',
 r.weather ? 'Weather ✅' : 'Weather ❌',
 ];
 el.textContent = `Background capture: ${parts.join(' | ')}`;
 });
 // Season track-specs pre-cache (Calendar.asp -> every track's avgSpeed/lapDistance) - see
 // backgroundCacheSeasonTrackSpecs. Independent of the per-race capture above; no-ops instantly
 // once the season's already fully cached (tracked via GM value), so this is cheap on every
 // subsequent call despite living inside the same 30-min-throttled block.
  detectLeagueFresh().then((info) => {
  if (info && info.group) backgroundCacheSeasonTrackSpecs(info.group);
  });
 } else if (bgStatusEl) {
 bgStatusEl.textContent = `Background capture skipped (ran ${formatRelativeTime(lastBgCapture)} - throttled to every 30 min, click Update All Data to force).`;
 }

 // Update All button handler
 setTimeout(() => {
 const btn = document.getElementById('gpro-update-all');
 if (btn) btn.addEventListener('click', async () => {
 btn.textContent = '⏳ Fetching...';
 btn.disabled = true;
 btn.style.background = '#374151';
 // API endpoint data still respects the 20-min cache even here (this button doesn't bypass
 // it - forcing a real re-fetch every click would blow through the request budget fast).
 // Only the DriverProfile/TrackDetails/Suppliers/Staff/Weather background capture is forced.
 await renderHome(true);
 });
 }, 50);

 } catch (err) {
 body(mkRec(`<strong>Error:</strong> ${err.message}`, 'bad') +
 `<div style="margin-top:8px;display:flex;gap:6px;">` +
 `<button id="gpro-retry-home" style="background:#374151;color:#d1d5db;border:none;padding:5px 14px;border-radius:6px;cursor:pointer;font-size:12px;">Retry</button>` +
 `<button id="gpro-cfg-home" style="background:#374151;color:#d1d5db;border:none;padding:5px 14px;border-radius:6px;cursor:pointer;font-size:12px;">Settings</button></div>`);
 setTimeout(() => {
 document.getElementById('gpro-retry-home')?.addEventListener('click', () => renderHome());
 document.getElementById('gpro-cfg-home')?.addEventListener('click', showSettingsModal);
 }, 100);
 }
 }

 // ============================================================
 // STAFF & FACILITIES IDEAL LEVELS
 // Canonical data lives in gpro-data.js (staffSkills/facilityTargetsData/carIdealLevels) - not duplicated here.
 const STAFF_SKILLS = D.staffSkills || [
 { key: 'concentration', label: 'Concentration', priority: 1, trainable: true, weight: 'High' },
 { key: 'stressHandling', label: 'Stress Handling', priority: 2, trainable: true, weight: 'High' },
 { key: 'efficiency', label: 'Efficiency', priority: 3, trainable: true, weight: 'Medium' },
 { key: 'technicalSkill', label: 'Technical Skill', priority: 4, trainable: false, weight: 'Not purchasable via training' },
 { key: 'experience', label: 'Experience', priority: 5, trainable: false, weight: 'Not purchasable via training' },
 { key: 'motivation', label: 'Motivation', priority: 6, trainable: false, weight: 'Not purchasable via training' },
 ];
 const FACILITY_TARGETS = D.facilityTargetsData || [
 { key: 'pitstopTrainingCenter', label: 'Pitstop Training Center', targetLvl: 20, priority: 1, note: 'Reduces pitstop time' },
 { key: 'engineering', label: 'Engineering', targetLvl: 15, priority: 2, note: 'Car performance' },
 { key: 'rdWorkshop', label: 'R&D Workshop', targetLvl: 10, priority: 3, note: 'Enables higher part levels' },
 { key: 'rdDesign', label: 'R&D Design', targetLvl: 10, priority: 4, note: 'Unlocks advanced setups' },
 { key: 'lab', label: 'Lab', targetLvl: 5, priority: 5, note: 'Research efficiency' },
 { key: 'commercial', label: 'Commercial', targetLvl: 15, priority: 6, note: 'Sponsorship income' },
 { key: 'windtunnel', label: 'Windtunnel', targetLvl: 0, priority: 7, note: 'Low priority in Amateur' },
 ];
 // ============================================================
 // RENDER: STAFF & FACILITIES (StaffAndFacilities.asp)
 // ============================================================
 // Real league detection (unblocks the multi-league TODO's prerequisite) - /Menu's `group` field
 // is e.g. "Rookie - 31" (confirmed via gpro-public-api.yml's MenuResponse example, reviewed
 // 2026-07-19); splitting on " - " gives the league name directly in the exact casing
 // D.leagues/D.risks/D.facilityTargets/D.staffPriority/D.driverSelection already key by, so no
 // abbreviation-guessing (class: "Ro" etc) needed.
  // League is season-changing data (promotion/demotion between seasons) and therefore must NEVER
  // come from the eternal stale /Menu cache: getStaleData('/Menu') has no TTL, so a cached copy
  // from a previous league (e.g. "Amateur - 3" captured before a demotion to Rookie) would pin
  // the wrong league forever. Real bug fixed 2026-08-10: the market advisor kept showing Amateur guidance after
  // the account demoted to Rookie. Resolve fresh instead, cheapest first:
  //   1) current page's own group link (<a href="Standings.asp?Group=Rookie - 31">) - free, always current
  //   2) the last group captured from a page (stale /Menu cache, flagged as such)
  function parseLeagueGroupFromDom() {
  try {
  // Scan EVERY Standings.asp?Group= link on the current page, not just the first - a page can
  // carry several (sidebar + manager-info table + driver-contract table), and the first in DOM
  // order isn't necessarily the manager's own group. Keep only ones whose league name is one we
  // actually know about (so a stray link to some other group can't override the real league),
  // then pick the league that appears most often across those links.
  const known = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.leagues) ? Object.keys(GPRO_DATA.leagues) : ['Rookie', 'Amateur', 'Pro', 'Master', 'Elite'];
  const links = Array.from(document.querySelectorAll('a[href*="Standings.asp"][href*="Group="]'));
  const candidates = [];
  links.forEach((a) => {
  const href = a.getAttribute('href') || '';
  const m = href.match(/Group=([^&]+)/i);
  if (!m) return;
  let group = m[1];
  try { group = decodeURIComponent(group).replace(/\+/g, ' ').trim(); } catch (e) { /* keep raw */ }
  const league = String(group).split(' - ')[0].trim();
  if (known.indexOf(league) !== -1) candidates.push({ group, league });
  });
  if (!candidates.length) return null;
  const freq = {};
  candidates.forEach((c) => { freq[c.league] = (freq[c.league] || 0) + 1; });
  const best = candidates.slice().sort((x, y) => (freq[y.league] || 0) - (freq[x.league] || 0))[0];
  logDebug('parseLeagueGroupFromDom ->', best.group, 'from', links.length, 'standings links');
  return best.group;
  } catch (e) { return null; }
  }

  async function detectLeagueFresh() {
  // Priority: trust a live page reading over any cached value. A fresh DOM group is written back
  // into the /Menu cache so every other reader (background track-specs pre-cache, renderHome,
  // etc) self-corrects instead of staying pinned to a previous season's league.
  const domGroup = parseLeagueGroupFromDom();
  if (domGroup) {
  setStaleData('/Menu', { group: domGroup });
  return { league: String(domGroup).split(' - ')[0].trim() || null, group: domGroup, source: 'DOM' };
  }
  const stale = getStaleData('/Menu');
  const group = stale && stale.data && stale.data.group ? String(stale.data.group) : null;
  if (group) return { league: group.split(' - ')[0].trim(), group, source: 'stale' };
  return { league: null, group: null, source: 'none' };
  }

  // Small diagnostic line showing which league the panel resolved and where that value came from
  // (page / live API / stale cache). Makes a wrong-league panel diagnosable at a glance instead
  // of silently trusting a cached value - this exact confusion (Rookie account shown Amateur
  // guidance) is what detectLeagueFresh() was built to fix.
  function leagueSourceLine(leagueInfo) {
  const league = leagueInfo && leagueInfo.league;
  if (!league) {
  return `<div style="font-size:9px;color:#ef4444;margin:4px 0;">League: unknown - no group link on this page and none captured yet. Edit "What to look for" below, or set currentLeague in gpro-data.js.</div>`;
  }
  const srcText = { DOM: 'read off this page', stale: '⚠ from the last page that showed it - may be out of date' }[leagueInfo.source] || leagueInfo.source;
  const color = leagueInfo.source === 'stale' ? '#f59e0b' : '#9ca3af';
  return `<div style="font-size:9px;color:${color};margin:4px 0;">League: <b>${esc(league)}</b> (${srcText})</div>`;
  }

 function renderStaff(staffData, league) {
 let h = '';

  // League context (D.leagues/D.risks were sitting unused until this league was actually
  // detectable - see detectLeagueFresh). Informational only; doesn't change any calculation,
 // just surfaces the real caps/risk-ceiling for the account's actual league instead of leaving
 // the user to assume Amateur.
 if (league && D.leagues && D.leagues[league]) {
 const lg = D.leagues[league];
 const riskInfo = D.risks && D.risks[league];
 h += mkSection(`League: ${league}`,
 mkRow('Driver OA cap', lg.driverMaxOA) +
 mkRow('Facility level cap', lg.facilityMax) +
 mkRow('TD allowed', lg.tdAllowed ? 'Yes' : 'No') +
 (riskInfo ? mkRow('Typical CTR risk ceiling', `${riskInfo.max} (${riskInfo.note})`) : '') +
 `<div style="font-size:9px;color:#6b7280;margin-top:4px;">${lg.description}</div>`
 );
 }

 // Parse staff from API data or DOM
 const staff = staffData || {};
 const skills = [
 { key: 'overall', label: 'Overall' },
 { key: 'experience', label: 'Experience' },
 { key: 'motivation', label: 'Motivation' },
 { key: 'technicalSkill', label: 'Technical Skill' },
 { key: 'stressHandling', label: 'Stress Handling' },
 { key: 'concentration', label: 'Concentration' },
 { key: 'efficiency', label: 'Efficiency' },
 ];

 // Staff skill overview
 let staffHtml = '';
 skills.forEach(s => {
 const val = parseInt(staff[s.key]) || 0;
 staffHtml += `<div style="display:flex;align-items:center;gap:6px;padding:3px 0;border-bottom:1px solid #1f2937;font-size:11px;">
 <span style="width:100px;color:#d1d5db;">${s.label}</span>
 <div style="flex:1;">
 <div style="${ST.wearBar}"><div style="height:100%;border-radius:3px;background:${val >= 20 ? '#10b981' : val >= 10 ? '#f59e0b' : '#ef4444'};width:${Math.min(100, val * 2.5)}%"></div></div>
 </div>
 <span style="width:24px;text-align:right;color:#f9fafb;font-weight:600;">${val}</span>
 </div>`;
 });
 h += mkSection('Staff Skills', staffHtml);

 // League-aware training order: D.staffPriority[league] is an array of skill labels in priority
 // order (different shape from STAFF_SKILLS' Amateur-only {key,priority} list) - matched via each
 // skill's own `label` since that's what both shapes share.
 const leaguePriorityList = league && D.staffPriority && D.staffPriority[league];

 // Training level cap = average facility level (game documentation: "Staff and Facilities" - training
 // level is capped by the average of your facility levels), computed here (moved up from
 // further below) so the Training Priority section can use the REAL cap instead of a hardcoded
 // "20" that assumed Amateur's typical average and was simply wrong whenever a manager's actual
 // facility average differed from 20 - a real bug, not just an Amateur-vs-other-league gap.
 const facilities = [
 { key: 'windtunnel', label: 'Windtunnel' },
 { key: 'pitstopTrainingCenter', label: 'Pitstop Training Center' },
 { key: 'rdWorkshop', label: 'R&D Workshop' },
 { key: 'rdDesign', label: 'R&D Design' },
 { key: 'engineering', label: 'Engineering' },
 { key: 'lab', label: 'Lab' },
 { key: 'commercial', label: 'Commercial' },
 ];
 const avgFacLevel = facilities.reduce((a, f) => a + (parseInt(staff[f.key]) || 0), 0) / facilities.length;
 // GPRO's own stated cap when the page provided it; the facility-average derivation is the fallback.
 const maxTraining = staff.maxTrainingLevel != null ? staff.maxTrainingLevel : Math.floor(avgFacLevel);

 // Training recommendations - order by the league's real priority list when we have one.
 // Real bug fixed 2026-07-27 (confirmed against the official GPRO wiki,
 // wiki.gpro.net/index.php?title=Staff_and_Facilities): only Concentration/Stress Handling/
 // Efficiency are actually purchasable training - Technical Skill/Experience/Motivation have no
 // training-session option at all, so they're filtered out here instead of being recommended as
 // if trainable. Same priority order across every league (training is capped by average facility
 // level, not by league directly) - Concentration first per community consensus on pit/strategy
 // error impact, Stress Handling second, Efficiency third.
 const orderedStaffSkills = (leaguePriorityList
 ? leaguePriorityList.map(label => STAFF_SKILLS.find(sk => sk.label === label)).filter(Boolean)
 : STAFF_SKILLS).filter(s => s.trainable !== false);
 let trainHtml = '';
 orderedStaffSkills.forEach(s => {
 const val = parseInt(staff[s.key]) || 0;
 const isMaxed = val >= maxTraining;
 // "MAXED" read as "nothing left to gain" even when the cap was 0 (no facilities) - the real
 // situation is "training is locked until facilities are raised" (2026-10-24 screenshot).
 const status = maxTraining === 0 ? '🔒 Locked — max training level is 0'
 : isMaxed ? `At training cap (${maxTraining})` : `Can train to ${maxTraining} (${maxTraining - val} more)`;
 const color = maxTraining === 0 ? '#6b7280' : isMaxed ? '#10b981' : '#f59e0b';
 const costStr = s.cost ? ` — $${s.cost.toLocaleString()}/session` : '';
 trainHtml += `<div style="display:flex;align-items:center;gap:6px;padding:4px 0;border-bottom:1px solid #1f2937;font-size:11px;">
 <span style="width:4px;height:4px;border-radius:50%;background:${color};flex-shrink:0;"></span>
 <span style="width:110px;color:#d1d5db;">${s.label}${costStr}</span>
 <span style="color:${color};flex:1;font-weight:600;">${status}</span>
 </div>`;
 });
 h += mkSection('Training Priority', trainHtml +
 `<span style="font-size:9px;color:#6b7280;">Only Concentration/Stress Handling/Efficiency are actually purchasable training (source: <a href="https://wiki.gpro.net/index.php?title=Staff_and_Facilities" target="_blank" style="color:#60a5fa;">GPRO Wiki</a>) - Technical Skill/Experience/Motivation aren't trainable at all, shown in Staff Skills above for reference only. Max training level = average of facility levels (currently ${maxTraining}).</span>`);

 // D.facilityTargets[league] is real per-league data (flat label->targetLevel), matched via
 // each facility's own `label` since that table has no `key` field. Falls back to
 // FACILITY_TARGETS' Amateur-only {key,targetLvl} shape when the league is unknown.
 const leagueFacilityTargets = league && D.facilityTargets && D.facilityTargets[league];
 const facilityMax = (league && D.leagues && D.leagues[league] && D.leagues[league].facilityMax) || 40;
 let facHtml = '';
 facilities.forEach(f => {
 const val = parseInt(staff[f.key]) || 0;
 const targetLvl = leagueFacilityTargets ? (leagueFacilityTargets[f.label] || 0) : (FACILITY_TARGETS.find(ft => ft.key === f.key)?.targetLvl || 0);
 const atTarget = val >= targetLvl;
 const color = atTarget ? '#10b981' : val >= targetLvl * 0.5 ? '#f59e0b' : '#ef4444';
 facHtml += `<div style="display:flex;align-items:center;gap:6px;padding:4px 0;border-bottom:1px solid #1f2937;font-size:11px;">
 <span style="width:130px;color:#d1d5db;">${f.label}</span>
 <div style="flex:1;">
 <div style="${ST.wearBar}"><div style="height:100%;border-radius:3px;background:${color};width:${Math.min(100, val / facilityMax * 100)}%"></div></div>
 </div>
 <span style="width:24px;text-align:right;color:#f9fafb;font-weight:600;">L${val}</span>
 <span style="width:24px;text-align:right;color:#6b7280;font-size:9px;">→${targetLvl}</span>
 </div>`;
 });
 h += mkSection('Facilities', facHtml +
 `<span style="font-size:9px;color:#6b7280;">${league || 'Amateur'} max: L${facilityMax}. ${(league && D.facilityTargetNotes && D.facilityTargetNotes[league]) ? esc(D.facilityTargetNotes[league]) : 'Targets for balanced development.'}</span>`);

  h += mkSection('Training Level',
  mkRow('Average Facility Level', avgFacLevel.toFixed(1)) +
  mkRow('Max Training Level', `${maxTraining} (skill cap)`) +
   `<span style="font-size:9px;color:#6b7280;">Training level = average of all facility levels. Raise facilities to train staff higher.</span>`
   );

  // Facility Upgrade Priority (from gproanalyzer.info data + league targets)
  // Shows which facility gives the best ROI for training level improvement
  if (leagueFacilityTargets) {
  const facList = facilities.map(f => {
   const val = parseInt(staff[f.key]) || 0;
   const target = leagueFacilityTargets[f.label] || 0;
   const gap = Math.max(0, target - val);
   // Real price from the page's own dropdown (cost of going straight to the target level); null
   // when the dropdown wasn't readable - never a guessed per-level figure.
   const costs = staff.upgradeCosts && staff.upgradeCosts[f.key];
   const totalCost = costs && costs[target] != null ? costs[target] : null;
   return { ...f, val, target, gap, totalCost };
  }).filter(f => f.gap > 0).sort((a, b) => b.gap - a.gap);

  if (facList.length > 0) {
   let facHtml = '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:9px;">';
   facHtml += '<tr style="color:#60a5fa;font-weight:700;"><td style="padding:2px;">Facility</td><td style="text-align:center;">Lvl</td><td style="text-align:center;">Target</td><td style="text-align:center;">Gap</td><td style="text-align:center;">Cost</td></tr>';
   facList.forEach(f => {
    facHtml += `<tr><td style="padding:2px;color:#d1d5db;">${f.label}</td><td style="text-align:center;color:#9ca3af;">L${f.val}</td><td style="text-align:center;color:#9ca3af;">L${f.target}</td><td style="text-align:center;color:${f.gap > 5 ? '#ef4444' : '#f59e0b'};">+${f.gap}</td><td style="text-align:center;color:#f59e0b;">${f.totalCost != null ? '$' + f.totalCost.toLocaleString() : '?'}</td></tr>`;
   });
   facHtml += '</table></div>';
   // Affordability against the live cash balance (refreshed from gpro.asp / UpdateCar visits).
   const knownCosts = facList.filter(f => f.totalCost != null);
   const totalToTargets = knownCosts.reduce((a, f) => a + f.totalCost, 0);
   const cashNow = (getCachedCarData() || {}).cash;
   if (knownCosts.length) {
    const short = cashNow != null && cashNow > 0 ? totalToTargets - cashNow : null;
    facHtml += `<div style="font-size:10px;margin-top:4px;color:${short == null ? '#9ca3af' : short <= 0 ? '#10b981' : '#f59e0b'};">All targets${knownCosts.length < facList.length ? ' (priced ones)' : ''}: $${totalToTargets.toLocaleString()}${short == null ? '' : short <= 0 ? ` — affordable now (cash $${cashNow.toLocaleString()})` : ` — $${short.toLocaleString()} short of cash $${cashNow.toLocaleString()}; do them top-down as cash allows`}</div>`;
   }
   h += mkSection('Facility Upgrade Priority', facHtml + `<span style="font-size:9px;color:#6b7280;">Sorted by gap to league target. Cost = the page's own price to go straight to the target level (? = dropdown not readable). Training cap = average of the ${facilities.length} facilities, so each facility level adds ~${(1/facilities.length).toFixed(2)} to it. Upgrades add per-race maintenance too.</span>`);
  }
  }

  // Autopilot / "Fill this page's form": staff training (first trainable skill below GPRO's cap,
  // in the advisor's priority order) and facility upgrades (league targets in their listed order -
  // Rookie: Pitstop + Commercial first - while cash stays above the reserve). Two separate posts:
  // the page's one form has a button for each.
  {
  const cashNow = (getCachedCarData() || {}).cash || 0;
  const TRAIN_VALUES = { concentration: 'concentration', stressHandling: 'stresshandling', efficiency: 'efficiency' };
  const pick = maxTraining > 0 ? orderedStaffSkills.find((sk) => TRAIN_VALUES[sk.key] && (parseInt(staff[sk.key]) || 0) < maxTraining) : null;
  const trainCost = pick && pick.cost ? pick.cost : 0;
  publishPlan('staffTrain', { form: 'Form1', submit: 'btnTrainStaff', fields: pick ? { TrainType: TRAIN_VALUES[pick.key] } : {},
  skip: maxTraining === 0 ? 'training locked (max training level 0)' : !pick ? `every trainable skill is at the cap (${maxTraining})` : cashNow - trainCost < PILOT_CASH_RESERVE ? 'cash below the reserve' : null,
  summary: pick ? `${pick.label} ${parseInt(staff[pick.key]) || 0} → ${(parseInt(staff[pick.key]) || 0) + 1} ($${trainCost.toLocaleString()})` : '' });
  const SELECTS = { windtunnel: 'slWindtunnel', pitstopTrainingCenter: 'slPitStop', rdWorkshop: 'slRDWorkshop', rdDesign: 'slRDDesignCenter', engineering: 'slEngineering', lab: 'slLab', commercial: 'slCommercial' };
  const facFields = {}, facDone = [];
  let spend = 0;
  if (leagueFacilityTargets) {
  Object.keys(leagueFacilityTargets).forEach((label) => {
  const f = facilities.find((x) => x.label === label);
  if (!f) return;
  const target = leagueFacilityTargets[label] || 0, now = parseInt(staff[f.key]) || 0;
  const price = staff.upgradeCosts && staff.upgradeCosts[f.key] && staff.upgradeCosts[f.key][target];
  if (target <= now || price == null || cashNow - spend - price < PILOT_CASH_RESERVE) return;
  facFields[SELECTS[f.key]] = { text: `Upgrade to level ${target}` };
  spend += price; facDone.push(`${label} L${now}→L${target}`);
  });
  }
  publishPlan('facilities', { form: 'Form1', submit: 'btnUpdateFacilities', fields: facFields,
  skip: !leagueFacilityTargets ? 'no facility targets for this league' : !facDone.length ? 'facilities at target (or not affordable above the reserve)' : null,
  summary: `${facDone.join(', ')} ($${spend.toLocaleString()})` });
  }

  body(h);
  }

 // ============================================================
 // AUTOPILOT (v6.29.0) - modelled on the user's PM Copilot / FTP Advisor autopilots
 // ============================================================
 // Each advisor render publishes the values it recommends for its page's own form
 // (publishPlan). The autopilot opens that page in a hidden iframe whose window.name carries the
 // job ('gpro-autopilot:{json}', which survives the form POST); the script instance inside the
 // frame renders as usual, fills the form from its plan and - unless previewing - posts it, then
 // reports back to the top window with postMessage. Every step is OFF until switched on, Preview
 // fills without posting, and each step runs once per race - once submitted, never touched again
 // (Q1 -> Q2 -> race setup, each only after the previous is really done). Form field names were read off the live pages 2026-10-30 (Q1 risk select is
 // `Risk`; every form carries a hidden `manPostToken`, which stays as the page set it).
 // GPRO's Terms of Service (checked 2026-10-30) ban unreasonable server load and harvesting data
 // for commercial use, nothing about filling your own forms - so page fetches stay sequential
 // with pauses (PILOT_FETCH_GAP_MS) and the history harvest trickles PILOT_HARVEST_PER_RUN pages.
 const AUTO_FRAME_PREFIX = 'gpro-autopilot:';
 const IN_AUTO_FRAME = typeof window.name === 'string' && window.name.indexOf(AUTO_FRAME_PREFIX) === 0;
 const PILOT_KEY = 'gpro_autopilot';
 const PILOT_RUN_EVERY_MIN = 20;
 const PILOT_FETCH_GAP_MS = 1500;
 const PILOT_HARVEST_PER_RUN = 12;
 const PILOT_FRAME_TIMEOUT_MS = 60000;
 // Own safety floor (not a game rule): the autopilot never spends below this, so a race's
 // salaries/maintenance (~$1M/race for this Rookie team, S113 R5 finance) can always be paid.
 const PILOT_CASH_RESERVE = 5000000;
 const TYRE_CODES = { 'Extra Soft': 1, 'Soft': 2, 'Medium': 3, 'Hard': 4, 'Rain': 6 };
 const BUY_SELECTS = ['BuyChassis', 'BuyEngine', 'BuyFWing', 'BuyRWing', 'BuyUnderbody', 'BuySidepods', 'BuyCooling', 'BuyGear', 'BuyBrakes', 'BuySusp', 'BuyElectronics'];
 // Run order matters: testing BEFORE parts (GPRO allows one car update per race and testing wears
 // parts - S113 R12: the car was updated first, testing then took the gearbox 80 -> 92% with no
 // update left), parts before Q1 (the setup depends on part levels), Q1 before Q2 (Q1 fixes the
 // race's dry compound, Q2 the start fuel), race setup last.
 const PILOT_STEPS = [
 { key: 'testing', label: 'Testing for car points (league timing, wear + cash gated)', url: 'Testing.asp', repeat: 10 },
 { key: 'car', label: 'Car parts — only when a part would break', url: 'UpdateCar.asp' },
 { key: 'staffTrain', label: 'Staff training', url: 'StaffAndFacilities.asp' },
 { key: 'facilities', label: 'Facility upgrades (league targets, cash permitting)', url: 'StaffAndFacilities.asp' },
 { key: 'driverTrain', label: 'Driver training', url: 'TrainingSession.asp' },
 { key: 'sponsors', label: 'Sponsor negotiations — answer questions, keep 2 going', url: 'NegotiationsOverview.asp', resolve: (log) => resolveSponsorJobs(log), everyRun: true },
 { key: 'q1', label: 'Q1 lap', url: 'Qualify.asp' },
 { key: 'q2', label: 'Q2 lap + start fuel', url: 'Qualify2.asp' },
 { key: 'race', label: 'Race setup & strategy', url: 'RaceSetup.asp' },
 ];

 // ---- plans published by the advisor renders ----
 const PAGE_PLANS = {};
 // plan.problems: the plan's own self-check (see racePlanProblems etc.) - any problem blocks the
 // copilot from posting it, and the page banner shows it. plan.locked: GPRO has fixed this step for
 // the race (Q1/Q2 driven) - the banner says so instead of comparing.
 function publishPlan(step, plan) {
 const p = Object.assign({ step }, plan);
 if (p.problems && p.problems.length) p.skip = `plan self-check failed - not posted: ${p.problems.join('; ')}`;
 PAGE_PLANS[step] = p;
 schedulePlanCheck();
 }
 // ---- page vs advisor check (v6.45.0, user 2026-11-18: "ensure this issue doesn't happen going
 // forward") ----
 // After every advisor render, and live while the user edits the form, compares each field the
 // advisor's plan sets with what GPRO's form holds now, using the same option matching as fillForm.
 // One banner at the top of the panel: green = the page holds the advisor's values, amber = not
 // entered yet, red = GPRO has SAVED something else (race setup) or the plan failed its own check.
 // S113 R11 Las Vegas: the saved refuels were 33/34 while the advisor said 30/79/81 - nothing
 // on screen said they differed.
 const PLAN_CHECK_LABELS = { q1: 'Qualify 1', q2: 'Qualify 2', race: 'Race setup', car: 'Car parts', staffTrain: 'Staff training', facilities: 'Facilities', driverTrain: 'Driver training', testing: 'Testing', sponsorAnswer: 'Sponsor answer', sponsorStart: 'Sponsor negotiation' };
 let planCheckTimers = [];
 function schedulePlanCheck() {
 if (window.top !== window.self) return; // hidden copilot frame: no panel to show it on
 planCheckTimers.forEach(clearTimeout);
 // now (after the render's body()) and again after the page pre-fill has run
 planCheckTimers = [0, 1500].map((ms) => setTimeout(showPlanCheck, ms));
 }
 function radioLabel(x) {
 return ((x.labels && x.labels[0] && x.labels[0].textContent) || (x.nextSibling && x.nextSibling.textContent) || (x.parentElement && x.parentElement.textContent) || '').replace(/\s+/g, ' ').trim();
 }
 function planWantedOption(el, want) {
 const opts = Array.from(el.options);
 // {dry: code}: that compound if the page still offers it, else the one dry compound an earlier
 // dry session already locked in (GPRO allows one dry compound per race).
 if (want && typeof want === 'object' && 'dry' in want) return opts.find((o) => o.value === String(want.dry)) || opts.find((o) => o.value && o.value !== '0' && o.value !== '6') || null;
 // Option texts use non-breaking spaces (facility selects, 2026-10-30), and "level 2" must not
 // match "level 20" - so compare whitespace-normalized text with a non-digit after the prefix.
 if (want && typeof want === 'object' && want.text) return opts.find((o) => { const t = o.textContent.replace(/\s+/g, ' ').trim(); return t.indexOf(want.text) === 0 && !/\d/.test(t.charAt(want.text.length)); }) || null;
 return opts.find((o) => o.value === String(want)) || null;
 }
 function planValueLabel(want) { return want && typeof want === 'object' ? (want.text || want.dry || JSON.stringify(want)) : String(want); }
 // [{name, page, plan}] for every plan field the form doesn't hold; null when the form isn't here.
 function planPageDiff(plan, doc) {
 const form = doc.forms[plan.form] || doc.querySelector(`form[name="${plan.form}"]`);
 if (!form) return null;
 const diffs = [];
 // Boost laps are a SET spread over three interchangeable boxes, not positional slots (user
 // 2026-12-05: the banner claimed "page 0 → advisor 41 · page 41 → advisor 51 · page 51 → advisor 0"
 // — box1=0/box2=41/box3=51 and box1=41/box2=51/box3=0 boost the SAME two laps, so the saved setup
 // already matched and re-confirming would change nothing). Compare the non-zero laps as a sorted
 // set and report at most one line.
 const BOOST_RE = /^BoostLap\d+$/;
 const boostNames = Object.keys(plan.fields || {}).filter((n) => BOOST_RE.test(n));
 if (boostNames.length) {
 const pageSet = [], planSet = [];
 boostNames.forEach((name) => {
 const el = form.elements[name];
 let w = plan.fields[name];
 if (w && typeof w === 'object' && 'ifEnabled' in w) w = w.ifEnabled;
 const pv = el ? (parseInt(String(el.value).trim(), 10) || 0) : 0;
 const wv = parseInt(String(w), 10) || 0;
 if (pv > 0) pageSet.push(pv);
 if (wv > 0) planSet.push(wv);
 });
 pageSet.sort((a, b) => a - b); planSet.sort((a, b) => a - b);
 if (pageSet.join(',') !== planSet.join(',')) {
 diffs.push({ name: 'Boost laps (as a set)', page: pageSet.join(', ') || 'none', plan: planSet.join(', ') || 'none' });
 }
 }
 Object.keys(plan.fields || {}).forEach((name) => {
 if (BOOST_RE.test(name)) return; // handled as a set above
 let want = plan.fields[name];
 const el = form.elements[name];
 if (want && typeof want === 'object' && 'ifEnabled' in want) { if (!el || el.disabled) return; want = want.ifEnabled; }
 if (!el) { diffs.push({ name, page: '(not on the page)', plan: planValueLabel(want) }); return; }
 if (el.length != null && el.tagName !== 'SELECT') {
 const cur = Array.from(el).find((x) => x.checked);
 const ok = cur && (want && typeof want === 'object' && want.text ? radioLabel(cur).toLowerCase().indexOf(want.text.toLowerCase()) !== -1 : cur.value === String(want));
 if (!ok) diffs.push({ name, page: cur ? radioLabel(cur) || cur.value : '(none)', plan: planValueLabel(want) });
 return;
 }
 if (el.tagName === 'SELECT') {
 const opt = planWantedOption(el, want), cur = el.options[el.selectedIndex];
 if (!opt || !cur || opt.value !== cur.value) diffs.push({ name, page: cur ? cur.textContent.trim() : '(none)', plan: opt ? opt.textContent.trim() : planValueLabel(want) });
 return;
 }
 if (el.type === 'checkbox') { if (el.checked !== !!want) diffs.push({ name, page: el.checked ? 'on' : 'off', plan: want ? 'on' : 'off' }); return; }
 const a = String(el.value == null ? '' : el.value).trim(), b = String(want);
 const same = (a !== '' && !isNaN(+a) && !isNaN(+b)) ? +a === +b : a === b;
 if (!same) diffs.push({ name, page: a || '(empty)', plan: b });
 });
 return { form, diffs };
 }
 function showPlanCheck() {
 const bdy = document.getElementById('gpro-bdy');
 if (!bdy) return;
 const tone = { ok: ['#052e1a', '#10b981', '#a7f3d0'], warn: ['#2d2106', '#f59e0b', '#fde68a'], bad: ['#3b0d0d', '#ef4444', '#fecaca'], info: ['#111827', '#4b5563', '#9ca3af'] };
 const lines = [];
 Object.values(PAGE_PLANS).forEach((plan) => {
 const r = planPageDiff(plan, document);
 if (!r) return;
 const label = PLAN_CHECK_LABELS[plan.step] || plan.step;
 if (!r.form.dataset.gproPlanCheck) {
 r.form.dataset.gproPlanCheck = '1';
 const again = () => { planCheckTimers.forEach(clearTimeout); planCheckTimers = [setTimeout(showPlanCheck, 150)]; };
 r.form.addEventListener('input', again); r.form.addEventListener('change', again);
 }
 const list = r.diffs.slice(0, 8).map((d) => `${d.name}: page ${d.page} → advisor ${d.plan}`).join(' · ') + (r.diffs.length > 8 ? ` · +${r.diffs.length - 8} more` : '');
 if (plan.problems && plan.problems.length) lines.push(['bad', `⛔ ${label}: the advisor's plan failed its own check, so the copilot won't post it - ${plan.problems.join('; ')}`]);
 else if (plan.locked) lines.push(['info', `🔒 ${label}: already done for this race - GPRO has fixed it.`]);
 else if (plan.confirmed) lines.push(r.diffs.length ? ['bad', `⚠️ ${label}: GPRO's SAVED values differ from the advisor - this is not what will be raced: ${list}. Use "Fill this page's form", then Confirm.`] : ['ok', `✅ ${label}: GPRO's saved values match the advisor.`]);
 else if (!Object.keys(plan.fields || {}).length || plan.skip) lines.push(['info', `${label}: advisor - no action${plan.skip ? ` (${plan.skip})` : ''}.`]);
 else lines.push(r.diffs.length ? ['warn', `✏️ ${label}: page not yet set to the advisor's plan: ${list}.`] : ['ok', `✅ ${label}: form set to the advisor's plan${plan.step === 'race' ? '' : ' - nothing happens until the button on the page is pressed'}.`]);
 });
 let box = document.getElementById('gpro-plancheck');
 if (!lines.length) { if (box) box.remove(); return; }
 if (!box || box.parentNode !== bdy) { if (box) box.remove(); box = document.createElement('div'); box.id = 'gpro-plancheck'; bdy.insertBefore(box, bdy.firstChild); }
 box.innerHTML = lines.map(([t, msg]) => { const c = tone[t]; return `<div style="background:${c[0]};border:1px solid ${c[1]};color:${c[2]};font-size:10px;padding:5px 7px;border-radius:6px;margin-bottom:5px;">${esc(msg)}</div>`; }).join('');
 }
 function planSig(fields) { return JSON.stringify(Object.keys(fields).sort().map((k) => [k, fields[k]])); }

 // Sets the page form's fields by name. A value may be {text:'Replace with level 2'} (option chosen
 // by its text - UpdateCar/facility option VALUES are relative steps, not levels) or '@dry' (the
 // one dry compound Q2 offers after Q1). Fields we set are re-enabled: Q1's Risk select stays
 // disabled until the Qualify radio's onclick runs, and a disabled field is never posted.
 // A plan's `submit` is the button's name, or '@submit' for the form's only submit button (sponsor
 // forms have unnamed/varying ones).
 function planSubmitButton(form, submit) {
 return submit === '@submit' ? form.querySelector('input[type="submit"], button[type="submit"]') : form.elements[submit];
 }
 function fillForm(plan, doc) {
 const form = doc.forms[plan.form] || doc.querySelector(`form[name="${plan.form}"]`);
 if (!form) return { error: `form "${plan.form}" not on the page` };
 const missing = [], set = [];
 Object.keys(plan.fields).forEach((name) => {
 let want = plan.fields[name];
 const el = form.elements[name];
 // {ifEnabled: v}: set only when GPRO leaves the field editable (RaceSetup's tyre selects are
 // locked by Q1/Q2 in a normal weekend) - a locked field is fine, not "missing".
 if (want && typeof want === 'object' && 'ifEnabled' in want) {
 if (!el || el.disabled) return;
 want = want.ifEnabled;
 }
 if (!el) { missing.push(name); return; }
 if (el.length != null && el.tagName !== 'SELECT') { // radio group
 // {text}: the option whose label reads like that (sponsor answers carry no meaningful value).
 const labelOf = (x) => radioLabel(x).toLowerCase();
 const r = (want && typeof want === 'object' && want.text)
 ? Array.from(el).find((x) => labelOf(x).indexOf(want.text.toLowerCase()) === 0) || Array.from(el).find((x) => labelOf(x).indexOf(want.text.toLowerCase()) !== -1)
 : Array.from(el).find((x) => x.value === String(want));
 if (!r) { missing.push(name); return; }
 r.checked = true; set.push(name); return;
 }
 if (el.tagName === 'SELECT') {
 const opt = planWantedOption(el, want);
 if (!opt) { missing.push(name); return; }
 el.disabled = false; el.value = opt.value;
 } else if (el.type === 'checkbox') {
 el.checked = !!want;
 } else {
 el.disabled = false; el.value = String(want);
 }
 el.dispatchEvent(new Event('change', { bubbles: true }));
 set.push(name);
 });
 const pd = planPageDiff(plan, doc);
 return { form, missing, set, invalid: formRangeProblems(form), unmatched: pd ? pd.diffs.filter((d) => missing.indexOf(d.name) === -1) : [] };
 }

 // Every enabled text box whose limits GPRO prints next to it - "(0 - 53)", "(0 - 999)", "(max 180
 // liters)", "(min 10 - max 180 liters)" - must hold a whole number inside them, whether the plan set
 // it or GPRO carried it over from the last race. 2026-11-11: Brands Hatch's rain wait 75 stayed in
 // Slovakiaring's (0 - 53) box and GPRO rejected the confirm; this catches that whole class before
 // anything is posted. Returns ["LapsWaitPitRain=75 (allowed 0-53)", ...].
 function formRangeProblems(form) {
 const out = [];
 Array.from(form.elements).forEach((el) => {
 if (el.disabled || el.readOnly || el.tagName !== 'INPUT' || !/^(text|number|)$/i.test(el.type || '')) return;
 const lim = printedLimits(el);
 if (!lim) return;
 const raw = String(el.value == null ? '' : el.value).trim();
 if (raw === '') return;
 const v = Number(raw);
 if (!Number.isInteger(v) || v < lim.min || v > lim.max) out.push(`${el.name}=${raw} (allowed ${lim.min}-${lim.max})`);
 });
 return out;
 }
 function printedLimits(el) {
 const cell = el.closest('td');
 const texts = [];
 if (cell) { texts.push(cell.textContent); if (cell.nextElementSibling) texts.push(cell.nextElementSibling.textContent); }
 const row = el.closest('tr');
 if (row && row.querySelectorAll('input[type="text"], input:not([type])').length <= 3) texts.push(row.textContent);
 for (const t of texts) {
 const m = /\(\s*(?:min\s*)?(\d+)\s*-\s*(?:max\s*)?(\d+)[^)]*\)/i.exec(t) || null;
 if (m) return { min: +m[1], max: +m[2] };
 const mx = /\(\s*max\s*(\d+)[^)]*\)/i.exec(t);
 if (mx) return { min: 0, max: +mx[1] };
 }
 return null;
 }

 // Submits the way a click does: requestSubmit(button) runs the page's own onsubmit (e.g. Q1's
 // SubmitForm -> validateForm, which then DISABLES Drive lap, so a real click never sends
 // `DriveLap`) and builds the same form data a browser would. v6.29-6.30 instead appended a hidden
 // DriveLap=Drive lap and called form.submit(); GPRO accepted the request but drove no lap
 // (S113 R6 Q1, 2026-10-31) - the first real autopilot post. The button's own onclick (UpdateCar's
 // total check, Training's confirm) isn't fired by requestSubmit; page dialogs inside the frame are
 // swallowed and their text reported (autopilotFrameHook).
 function submitPlannedForm(form, submitName) {
 const btn = planSubmitButton(form, submitName);
 if (!btn) return `the page has no "${submitName}" button`;
 if (btn.disabled) return `the page's "${btn.value || submitName}" button is disabled`;
 if (typeof form.requestSubmit === 'function') form.requestSubmit(btn);
 else btn.click();
 return null;
 }

 // ---- inside the hidden frame ----
 function autopilotFrameHook() {
 if (!IN_AUTO_FRAME) return;
 let job;
 try { job = JSON.parse(window.name.slice(AUTO_FRAME_PREFIX.length)); } catch (e) { return; }
 const report = (r) => { try { window.parent.postMessage(Object.assign({ gproAutopilot: true, id: job.id, step: job.step }, r), location.origin); } catch (e) { logError('autopilot report failed', e); } };
 // A hidden frame must never pop a dialog at the user: alerts (validation errors) are captured
 // and reported, confirms answered yes (the user switched this step on).
 const dialogs = [];
 try {
 const pageWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
 pageWin.alert = (m) => { dialogs.push(String(m)); };
 pageWin.confirm = (m) => { dialogs.push(String(m)); return true; };
 } catch (e) { logError('dialog override failed', e); }
 if (job.stage === 'submitted' && job.step === 'q1' && !job.dryAnswered && document.querySelector('select#DryTyres, select[name="DryTyres"]')) {
 job.dryAnswered = true; window.name = AUTO_FRAME_PREFIX + JSON.stringify(job);
 if (answerDryTyresScreen(document, job.meta)) return;
 return report({ ok: false, msg: 'GPRO asked for the dry compound but the advisor has none' });
 }
 if (job.stage === 'submitted') {
 // First message-looking line on the result page (GPRO's notices), for the activity log.
 const msgEl = Array.from(document.querySelectorAll('.error, .errormsg, .notice, .warning, font[color], .alert, p, td'))
 .map((e) => e.textContent.replace(/\s+/g, ' ').trim()).find((t) => t.length > 8 && t.length < 220 && /(not |can't|cannot|error|invalid|must|already|only|success|saved|updated|confirmed)/i.test(t));
 report({ ok: true, posted: true, page: location.pathname.split('/').pop(), pageMsg: msgEl || '' });
 return;
 }
 const plan = PAGE_PLANS[job.step];
 if (!plan) return report({ ok: false, msg: 'the advisor computed no plan on this page' });
 if (plan.skip) return report({ ok: true, skipped: true, msg: plan.skip });
 const r = fillForm(plan, document);
 if (r.error) return report({ ok: false, msg: r.error });
 if (r.missing.length) return report({ ok: false, msg: `couldn't set ${r.missing.join(', ')}` });
 if (r.invalid && r.invalid.length) return report({ ok: false, msg: `not posted - outside GPRO's limits: ${r.invalid.join(', ')}` });
 if (r.unmatched && r.unmatched.length) return report({ ok: false, msg: `not posted - the form doesn't hold the plan after filling: ${r.unmatched.map((d) => `${d.name} ${d.page}≠${d.plan}`).join(', ')}` });
 if (job.dryRun) return report({ ok: true, preview: true, msg: plan.summary, sig: plan.sig });
 job.stage = 'submitted'; job.meta = plan.meta || null;
 window.name = AUTO_FRAME_PREFIX + JSON.stringify(job);
 const err = submitPlannedForm(r.form, plan.submit);
 if (err) { job.stage = 'fill'; window.name = AUTO_FRAME_PREFIX + JSON.stringify(job); report({ ok: false, msg: err }); return; }
 report({ ok: true, posting: true, msg: plan.summary, sig: plan.sig, fields: plan.fields, meta: plan.meta || null });
 // If the page's own validation stopped the submit, the frame never navigates - say why. The
 // timer dies with the page once the post is under way (pagehide), so a slow reply isn't a failure.
 const stuck = setTimeout(() => {
 job.stage = 'fill'; window.name = AUTO_FRAME_PREFIX + JSON.stringify(job);
 report({ ok: false, msg: `the page didn't submit${dialogs.length ? ': ' + dialogs.join(' / ').replace(/\s+/g, ' ').slice(0, 200) : ''}` });
 }, 8000);
 window.addEventListener('pagehide', () => clearTimeout(stuck));
 }

 // ---- top window: run one step in a hidden frame ----
 function runFrameStep(step, dryRun) {
 return new Promise((resolve) => {
 const id = `${Date.now()}-${step.key}`;
 const frame = document.createElement('iframe');
 frame.name = AUTO_FRAME_PREFIX + JSON.stringify({ id, step: step.key, dryRun: !!dryRun, stage: 'fill' });
 frame.setAttribute('style', 'position:fixed;left:-4000px;top:0;width:1200px;height:900px;visibility:hidden;');
 let posting = null;
 const done = (r) => { clearTimeout(timer); window.removeEventListener('message', onMsg); frame.remove(); resolve(r); };
 const onMsg = (e) => {
 const d = e.data;
 if (!d || !d.gproAutopilot || d.id !== id || e.origin !== location.origin) return;
 if (d.posting) { posting = d; return; } // wait for the page the POST returns
 done(d.posted ? Object.assign({}, posting, d, { ok: true }) : d);
 };
 const timer = setTimeout(() => done({ ok: false, msg: posting ? 'posted, but the result page never reported back' : 'timed out waiting for the page' }), PILOT_FRAME_TIMEOUT_MS);
 window.addEventListener('message', onMsg);
 frame.src = `/${getLang()}/${step.url}`;
 document.body.appendChild(frame);
 });
 }

 // ---- state ----
 function pilotState() {
 let st = {};
 try { st = JSON.parse(GM_getValue(PILOT_KEY, '{}')) || {}; } catch (e) { st = {}; }
 st.steps = st.steps || {}; st.done = st.done || {}; st.log = st.log || []; st.harvest = st.harvest || {};
 return st;
 }
 function savePilotState(st) {
 st.log = st.log.slice(-40);
 GM_setValue(PILOT_KEY, JSON.stringify(st));
 }
 function pilotLog(msg) { const st = pilotState(); st.log.push({ t: Date.now(), msg }); savePilotState(st); }

 // Next race + its deadlines, from gpro.asp: "Next race: Season 113, Race 6: Oesterreichring GP"
 // and the page's own countdown script ("until: new Date(2026, 11-1, 3, 20, 0, 0), timezone: +60"
 // = race start; the `.qualiclose` countdown = qualifying close, 90 min earlier per the rules).
 function parseNextRace(html) {
 const m = html.match(/Next race:\s*(?:<\/strong>)?\s*Season\s*(\d+),\s*Race\s*(\d+)/i);
 if (!m) return null;
 const when = (sel) => {
 const r = html.match(new RegExp(sel + "'\\)\\.countdown\\(\\{\\s*until:\\s*new Date\\((\\d+),\\s*(\\d+)\\s*-\\s*1,\\s*(\\d+),\\s*(\\d+),\\s*(\\d+),\\s*(\\d+)\\),\\s*timezone:\\s*([+-]?\\d+)"));
 return r ? Date.UTC(+r[1], +r[2] - 1, +r[3], +r[4], +r[5], +r[6]) - (+r[7]) * 60000 : null;
 };
 const track = (html.match(/Next race:[\s\S]{0,200}?TrackDetails\.asp\?id=\d+"[^>]*>(?:<img[^>]*>)?\s*([^<]+)</i) || [])[1];
 return { key: `${m[1]}-${m[2]}`, season: +m[1], race: +m[2], track: track ? track.trim() : null, raceStart: when('#countdown'), qualiClose: when('\\.qualiclose') };
 }

 // ---- standings (promotion-aware money + testing policy) ----
 // Race points 10-8-6-5-4-3-2-1 for P1-P8: reproduces every top-5 total in Rookie-40 S113 after 5
 // races (e.g. 1,4,4,1,3 = 36; 7,1,3,2,4 = 31; 5,2,1,4,8 = 28). Rules 7.1: top 3 of every non-Elite
 // group are promoted.
 const PROMOTION_SPOTS = 3;
 function parseStandings(doc, ownIdm) {
 const rows = [];
 Array.from(doc.querySelectorAll('tr')).forEach((tr) => {
 if (tr.querySelector('tr')) return;
 const cells = Array.from(tr.children).map((c) => c.textContent.replace(/\s+/g, ' ').trim());
 const posIdx = cells.findIndex((c) => /^\d+\.$/.test(c));
 if (posIdx < 0) return;
 const link = tr.querySelector('a[href*="ManagerProfile.asp?IDM="]');
 const idm = link ? (link.getAttribute('href').match(/IDM=(\d+)/) || [])[1] : null;
 const nameIdx = cells.findIndex((c, i) => i > posIdx && /[A-Za-z]/.test(c));
 rows.push({ pos: parseInt(cells[posIdx]), name: nameIdx >= 0 ? cells[nameIdx] : '', idm, points: parseInt(cells[cells.length - 1]) || 0,
 racesDone: cells.slice(nameIdx + 1, -1).filter((c) => c && c !== '-').length, own: !!(ownIdm && idm === String(ownIdm)) });
 });
 rows.sort((a, b) => a.pos - b.pos);
 return rows;
 }
 async function captureStandings(homeDoc) {
 const achieve = homeDoc.querySelector('a[href*="ManagerProfile.asp?IDM="][href*="tab=achievements"]');
 const ownIdm = achieve ? (achieve.getAttribute('href').match(/IDM=(\d+)/) || [])[1] : null;
 const grpLink = homeDoc.querySelector('a[href*="Standings.asp?Group="]');
 if (!grpLink || !ownIdm) return null;
 const rows = parseStandings(new DOMParser().parseFromString(await fetchPageHTML(grpLink.getAttribute('href')), 'text/html'), ownIdm);
 const me = rows.find((r) => r.own);
 if (!me) return null;
 const at = (pos) => (rows.find((r) => r.pos === pos) || {}).points;
 const dropFrom = rows.length > 15 ? rows.length - 14 : null; // bottom 15 relegate (pos size-14 .. size)
 const standing = { group: decodeURIComponent((grpLink.getAttribute('href').match(/Group=([^&]+)/) || [])[1] || '').replace(/\+/g, ' '), pos: me.pos, points: me.points, racesDone: me.racesDone, groupSize: rows.length,
 dropFrom, dropPts: dropFrom ? at(dropFrom) : null, abovePts: dropFrom ? at(dropFrom - 1) : null,
 leader: at(1), lastPromoted: at(PROMOTION_SPOTS), firstOut: at(PROMOTION_SPOTS + 1), at: Date.now() };
 GM_setValue('gpro_standing', JSON.stringify(standing));
 // Short history (one entry per race weekend) for the points-rate projection.
 try {
 const hist = JSON.parse(GM_getValue('gpro_standing_history', '[]')) || [];
 const entry = { at: Date.now(), racesDone: standing.racesDone, pos: standing.pos, points: standing.points, dropPts: standing.dropPts };
 if (hist.length && hist[hist.length - 1].racesDone === entry.racesDone) hist[hist.length - 1] = entry; else hist.push(entry);
 GM_setValue('gpro_standing_history', JSON.stringify(hist.slice(-20)));
 } catch (e) {}
 return standing;
 }

 // ---- relegation safety (user 2026-12-12: "never get demoted is the play") ----
 // GPRO rules: the bottom 15 of every non-Rookie group relegate, and a negative balance relegates
 // regardless of position. Rookie has no lower league, so this line is only meaningful from Amateur
 // on. Uses the standings captured on the home page (gpro_standing, groupSize included since v6.47.0);
 // shows nothing until a standings capture exists.
 function mkSurvivalSection(league) {
 if (!league || league === 'Rookie') return '';
 let st = null;
 try { st = JSON.parse(GM_getValue('gpro_standing', 'null')); } catch (e) { st = null; }
 if (!st || st.pos == null) return '';
 const cash = (getCachedCarData() || {}).cash;
 const size = st.groupSize || null;
 const dropFrom = size ? size - 14 : null; // bottom 15 (positions size-14 .. size)
 const pts = typeof st.points === 'number' ? st.points : null;
 const dropPts = typeof st.dropPts === 'number' ? st.dropPts : null;
 const abovePts = typeof st.abovePts === 'number' ? st.abovePts : null;
 const debt = cash != null && cash < 0;
 // Points-rate projection: with at least two captures on different race weekends we know how fast
 // the drop line itself is scoring; extend that to the remaining rounds. Own heuristic, labelled.
 let projection = null;
 try {
 const hist = (JSON.parse(GM_getValue('gpro_standing_history', '[]')) || []).filter((h) => h && typeof h.racesDone === 'number' && typeof h.points === 'number' && typeof h.dropPts === 'number');
 const first = hist[0], last = hist[hist.length - 1];
 if (first && last && last.racesDone > first.racesDone) {
 const span = last.racesDone - first.racesDone;
 const myRate = (last.points - first.points) / span;
 const lineRate = (last.dropPts - first.dropPts) / span;
 const remaining = Math.max(0, 17 - last.racesDone);
 projection = { myRate, lineRate, remaining, gap: (last.points + myRate * remaining) - (last.dropPts + lineRate * remaining) };
 }
 } catch (e) { projection = null; }
 let row, tone;
 if (debt) {
 row = mkRow('Status', '<span style="color:#ef4444;font-weight:700;">NEGATIVE BALANCE — automatic relegation</span>') + mkRow('Drop zone', 'Fix the balance first — GPRO relegates debtors even from a safe position.');
 tone = 'bad';
 } else if (dropFrom == null) {
 row = mkRow('Status', 'Standings captured, group size not — open the dashboard once more so it is stored.') + mkRow('Position', 'P' + st.pos);
 tone = 'info';
 } else if (st.pos >= dropFrom) {
 const gap = (abovePts != null && pts != null) ? (abovePts - pts + 1) : null;
 row = mkRow('Status', '<span style="color:#ef4444;font-weight:700;">IN THE DROP ZONE</span> (bottom 15 relegate)') +
 mkRow('Position', 'P' + st.pos + ' of ' + size + ' — ' + (st.pos - dropFrom + 1) + ' place(s) into the relegation spots' + (gap != null && gap > 0 ? ` · ${gap} point${gap === 1 ? '' : 's'} to climb above P${dropFrom - 1}` : ''));
 tone = 'bad';
 } else {
 const cushion = (pts != null && dropPts != null) ? (pts - dropPts) : null;
 row = mkRow('Status', '<span style="color:#10b981;font-weight:700;">SAFE</span> by ' + (dropFrom - st.pos) + ' place(s)' + (cushion != null ? ' and ' + cushion + ' point' + (cushion === 1 ? '' : 's') : '')) +
 mkRow('Position', 'P' + st.pos + ' of ' + size + ' — relegation starts at P' + dropFrom + ' (bottom 15)' + (cushion != null ? ` · you ${pts} pts vs ${dropPts} on the line` : ''));
 tone = 'good';
 }
 if (projection) row += mkRow('Projection', (projection.gap >= 0 ? 'gap ' : 'DEFICIT ') + Math.abs(projection.gap).toFixed(1) + ' pts by the flag' + (projection.remaining ? ' (' + projection.remaining + ' race' + (projection.remaining !== 1 ? 's' : '') + ' left; you +' + projection.myRate.toFixed(1) + '/race vs the line +' + projection.lineRate.toFixed(1) + '/race)' : ' (season complete)') + ' — keep scoring at least as fast as the drop line.');
 return mkSection('Relegation safety', row + mkRec(tone === 'bad' ? 'Priority: survive. Points money is paid per race; finishing races (even outside the points) is worth more than DNFs, and the car must not break. Debt relegates regardless of position.' : 'You can spend and develop: relegation only takes the bottom 15. Points money still rewards finishing every race.', tone === 'bad' ? 'bad' : 'info') +
 `<div style="font-size:9px;color:#6b7280;margin-top:4px;">From the standings capture (P${st.pos}, ${st.points ?? '?'} pts${size ? `, group of ${size}` : ''}) and GPRO rules (bottom 15 relegate; negative balance relegates). Own summary, not a game prediction.</div>`);
 }

 // ---- race history harvest (RaceAnalysis.asp?SR=season,race) ----
 // innerText needs a rendered page; fetched pages are serialized with tabs between cells and
 // newlines between rows instead, which parseRaceAnalysisText reads the same way (checked against
 // the live S113 R4 page 2026-10-30: every field matched the screenshot seed).
 function docToText(doc) {
 const clone = doc.body.cloneNode(true);
 clone.querySelectorAll('script,style,noscript,select').forEach((n) => n.remove());
 clone.querySelectorAll('br,p,div,h1,h2,h3,li').forEach((c) => c.appendChild(doc.createTextNode(c.closest('td,th') ? ' ' : '\n')));
 clone.querySelectorAll('td,th').forEach((c) => c.appendChild(doc.createTextNode('\t')));
 clone.querySelectorAll('tr,table').forEach((c) => c.appendChild(doc.createTextNode('\n')));
 return clone.textContent.replace(/ /g, ' ').replace(/[ \r]+/g, ' ').replace(/ ?\t ?/g, '\t').replace(/ ?\n ?/g, '\n').replace(/\n{2,}/g, '\n');
 }
 const pause = (ms) => new Promise((r) => setTimeout(r, ms));
 // Races run while the manager wasn't a GPRO supporter are locked ("unlock ... for 0.4 supporter
 // credits", seen 2026-10-30 on every S112 race) - those parse to null and are remembered in
 // `harvest.locked` so they're never fetched again.
 async function harvestRaceHistory(say, maxPages) {
 const st = pilotState();
 const locked = new Set(st.harvest.locked || []);
 // A race counts as logged only once it carries its forecast windows - records captured before
 // v6.37.0 (and screenshot seeds) are re-read once so forecast-vs-reality covers them too.
 const logged = new Set(getRaceLog().filter((r) => r.forecast && r.forecast.windows && r.forecast.source === 'race report' && r.field).map((r) => `${r.season},${r.race}`));
 let queue = st.harvest.queue || [];
 if (!queue.length || Date.now() - (st.harvest.listedAt || 0) > 12 * 3600e3 || st.harvest.forecastPass !== 2) {
 // The season dropdown (S) lists every season this manager raced; each season's race dropdown
 // (SR) lists its races. Re-listed every 12 h so new races join the queue.
 const first = new DOMParser().parseFromString(await fetchPageHTML('RaceAnalysis.asp'), 'text/html');
 // Only the two newest seasons: older ones were all locked for this account (see above), and
 // listing 26 seasons every 12 h would be pointless load.
 const seasons = Array.from(first.querySelectorAll('select[name="S"] option')).map((o) => o.value).filter(Boolean).slice(0, 2);
 queue = [];
 for (const s of seasons) {
 await pause(PILOT_FETCH_GAP_MS);
 const d = new DOMParser().parseFromString(await fetchPageHTML(`RaceAnalysis.asp?S=${s}`), 'text/html');
 Array.from(d.querySelectorAll('select[name="SR"] option')).forEach((o) => { if (o.value && !logged.has(o.value) && !locked.has(o.value)) queue.push(o.value); });
 }
 st.harvest.listedAt = Date.now();
 st.harvest.forecastPass = 2; // 2 = re-read once more for the race summary (v6.40.0)
 }
 let added = 0, tried = 0;
 while (queue.length && tried < maxPages) {
 const sr = queue.shift(); tried++;
 await pause(PILOT_FETCH_GAP_MS);
 try {
 const rDoc = new DOMParser().parseFromString(await fetchPageHTML(`RaceAnalysis.asp?S=${sr.split(',')[0]}&SR=${sr}`), 'text/html');
 const rec = parseRaceAnalysisText(docToText(rDoc));
 if (rec) {
 const sumHref = raceSummaryHref(rDoc);
 if (sumHref) {
 await pause(PILOT_FETCH_GAP_MS);
 try { rec.field = parseRaceSummaryDoc(new DOMParser().parseFromString(await fetchPageHTML(sumHref), 'text/html')); } catch (e) { logError('race summary fetch failed', sr, e.message); }
 }
 saveRaceRecord(rec); added++;
 } else locked.add(sr);
 } catch (e) { logError('race history fetch failed', sr, e.message); }
 }
 const st2 = pilotState(); st2.harvest = { queue, listedAt: st.harvest.listedAt, locked: Array.from(locked), forecastPass: st.harvest.forecastPass || 0 }; savePilotState(st2);
 if (added) say(`📒 Race log: +${added} race${added !== 1 ? 's' : ''} from your history (${queue.length} still queued)`);
 }

 // GPRO's rain-Q1 follow-up screen: if this page asks for the race's dry compound, answer from the
 // plan and press Drive lap again. Returns true when it clicked (a new page load follows).
 function answerDryTyresScreen(doc, meta) {
 const sel = doc.querySelector('select#DryTyres, select[name="DryTyres"]');
 if (!sel || !meta || !meta.dryTyres) return false;
 const opt = Array.from(sel.options).find((o) => o.value === String(meta.dryTyres));
 const btn = sel.form && sel.form.elements.DriveLap;
 if (!opt || !btn || btn.disabled) return false;
 sel.value = opt.value;
 btn.click();
 return true;
 }

 // ---- season-end money plan (rules 5.4, 7.1-7.3) ----
 // Projection = cash now + races left x this season's average net race income (race log) + the
 // final-standings prize for the current position. Rules: top 3 promote; promoted managers pay 25%
 // on cash above $50M after the reset (7.3.2); a non-promoted Rookie is reset to nothing but the
 // driver (7.2); every manager who qualified for all 17 races gets $5M at the reset (7.2). Points
 // money is also paid but its amount isn't published, so it's left out. Own projection, labelled.
 const SEASON_RACES = 17;
 const TAX_LINE = 50000000, TAX_RATE = 0.25;
 function seasonMoneyPlan(league) {
 let standing = null;
 try { standing = JSON.parse(GM_getValue('gpro_standing', 'null')); } catch (e) { standing = null; }
 const cash = (getCachedCarData() || {}).cash;
 const log = getRaceLog();
 const season = log.length ? Math.max(...log.map((r) => r.season)) : null;
 const incomes = log.filter((r) => r.season === season && r.netIncome != null).map((r) => r.netIncome);
 if (!standing || !cash || !incomes.length) return null;
 const avgNet = incomes.reduce((a, b) => a + b, 0) / incomes.length;
 const racesLeft = Math.max(0, SEASON_RACES - standing.racesDone);
 const prizeArr = D.prizeMoney && D.prizeMoney.finalStandings && D.prizeMoney.finalStandings[league];
 const prize = prizeArr && standing.pos <= prizeArr.length ? prizeArr[standing.pos - 1] : 0;
 const projected = cash + racesLeft * avgNet + prize;
 const promoted = standing.pos <= PROMOTION_SPOTS;
 const surplus = Math.max(0, projected - TAX_LINE);
 return { cash, avgNet, races: incomes.length, racesLeft, prize, projected, promoted, surplus, tax: promoted ? surplus * TAX_RATE : 0, pos: standing.pos, league };
 }
 function mkSeasonMoneyPlan(league) {
 const m = seasonMoneyPlan(league);
 if (!m) return '';
 const $m = (v) => '$' + (v / 1e6).toFixed(1) + 'M';
 let advice;
 if (league === 'Rookie' && !m.promoted) advice = `You're P${m.pos}: only the top ${PROMOTION_SPOTS} are promoted, and a Rookie who stays down is reset to nothing but the driver - so this season's cash only matters for winning races now.`;
 else if (m.surplus > 0) advice = `If promoted, about ${$m(m.surplus)} would sit above the $50M tax line and lose ${$m(m.tax)} to the 25% tax. Spend that surplus before the last race on what carries over and earns: testing points first (the autopilot's testing step already spends only money above $50M)${league === 'Rookie' ? '. Facilities beyond Pitstop + Commercial only convert testing points (GPRO Newbie Guide), so leave them for Amateur' : ', then facilities that convert testing points'}.`;
 else advice = `Projected to stay under the $50M tax line - nothing to spend down.`;
 return mkSection('Season-end money plan', mkRow('Cash now', $m(m.cash)) +
 mkRow('Average net per race', `${$m(m.avgNet)} (${m.races} race${m.races !== 1 ? 's' : ''} logged)`) +
 mkRow(`Projected after ${m.racesLeft} more race${m.racesLeft !== 1 ? 's' : ''}`, `${$m(m.projected)}${m.prize ? ` incl. ${$m(m.prize)} P${m.pos} prize` : ''}`) +
 mkRec(advice, m.surplus > 0 && m.promoted ? 'warn' : 'info') +
 `<div style="font-size:9px;color:${PALETTE.textDim};margin-top:4px;">Own projection from GPRO rules 5.4/7.1-7.3 and your logged race income; before any further spending, plus the $5M all-races bonus and points money paid at the reset.</div>`);
 }

 // ---- sponsor negotiations ----
 // GPRO FAQ: "Your commercial team are spending too much time with too many sponsors, try
 // concentrating on 1 or 2 sponsors" - so at most SPONSOR_TARGET_NEGOTIATIONS at a time, and a new
 // one only while a car spot is free for it. Which sponsor: OWN HEURISTIC (GPRO publishes no formula)
 // from the Sponsors.asp ratings (createSkillGraph(n) = rating n+1 of 7, same as the sponsor page's
 // bars - Tecto read 7/3/4/3/3/5 on both, 2026-11-01): money first (finances x2), then patience and
 // reputation, minus negotiation difficulty, minus how far other managers already are ("Est avg
 // progress").
 const SPONSOR_TARGET_NEGOTIATIONS = 2;
 async function resolveSponsorJobs(log) {
 const ov = await fetchDoc('NegotiationsOverview.asp');
 const rows = Array.from(ov.querySelectorAll('tr')).filter((tr) => !tr.querySelector('tr'));
 const idOf = (tr) => { const a = tr.querySelector('a[href*="NegotiateSponsor.asp?ID="]'); return a ? (a.getAttribute('href').match(/ID=(\d+)/) || [])[1] : null; };
 const emptySpots = rows.filter((tr) => /Spot empty/i.test(tr.textContent)).length;
 const ongoing = rows.filter((tr) => tr.querySelector('select[name^="ddlPriority"]')).map(idOf).filter(Boolean);
 const active = rows.filter((tr) => /\bActive\b/.test(tr.textContent)).map(idOf).filter(Boolean);
 const jobs = [];
 for (const id of ongoing) {
 await pause(PILOT_FETCH_GAP_MS);
 const d = await fetchDoc(`NegotiateSponsor.asp?ID=${id}`);
 if (d.querySelector('input[name="answer"]')) jobs.push({ key: 'sponsors', plan: 'sponsorAnswer', url: `NegotiateSponsor.asp?ID=${id}` });
 }
 const room = Math.min(SPONSOR_TARGET_NEGOTIATIONS - ongoing.length, emptySpots - ongoing.length);
 if (room > 0) {
 await pause(PILOT_FETCH_GAP_MS);
 const list = await fetchDoc('Sponsors.asp');
 const cands = Array.from(list.querySelectorAll('tr')).filter((tr) => !tr.querySelector('tr') && tr.querySelector('a[href*="NegotiateSponsor.asp?ID="]')).map((tr) => {
 const r = (tr.textContent.match(/createSkillGraph\((\d+)\)/g) || []).map((x) => parseInt(x.replace(/\D/g, ''), 10) + 1);
 const est = parseFloat((tr.textContent.match(/(\d+(?:\.\d+)?)\s*%\s*$/) || tr.textContent.match(/(\d+(?:\.\d+)?)\s*%/) || [])[1]) || 0;
 const name = (tr.querySelector('a[href*="NegotiateSponsor.asp?ID="]').textContent || '').trim();
 return { id: idOf(tr), name, r, est, score: r.length === 6 ? 2 * r[0] + r[2] + r[3] - r[5] - est / 20 : -99 };
 }).filter((c) => c.id && c.r.length === 6 && ongoing.indexOf(c.id) === -1 && active.indexOf(c.id) === -1).sort((a, b) => b.score - a.score);
 cands.slice(0, room).forEach((c) => { jobs.push({ key: 'sponsors', plan: 'sponsorStart', url: `NegotiateSponsor.asp?ID=${c.id}`, label: c.name }); log(`· Sponsors: picking ${c.name} (finances ${c.r[0]}/7, patience ${c.r[2]}, negotiation ${c.r[5]}, others at ${c.est}% — own scoring)`); });
 }
 if (!jobs.length) log(`· Sponsors: nothing to answer${ongoing.length >= SPONSOR_TARGET_NEGOTIATIONS ? ` (${ongoing.length} negotiations running)` : emptySpots <= ongoing.length ? ' (no free car spot)' : ''}`);
 return jobs;
 }

 // ---- did it really happen? (read back from GPRO's own pages) ----
 // q1: Q2's "Drive lap" is disabled until Q1 has been driven (live 2026-10-30); q2: RaceSetup's
 // "Confirm settings" is disabled until Q2; car/facilities: their "Undo ..." button only enables
 // after an update this race; race: the saved fields equal the plan; testing: laps done went up.
 async function fetchDoc(path) { return new DOMParser().parseFromString(await fetchPageHTML(path), 'text/html'); }
 // "Qualify N lap data" table holds a lap time once that session is driven (live R6 pages). Q1's
 // table only appears after Q1; Q2's says "No qualify laps done" until Q2 - and the small Q1/Q2/grid
 // result tables right after it carry Q1's time, so only the row straight under the header counts.
 // Fills a DRIVEN session's (now empty) form boxes with the values GPRO recorded for that lap, read
 // from its own "Qualify N lap data" row - display only: nothing is submitted, and a driven session
 // can't be driven again. Without it the page shows blank boxes after the lap (user, 2026-10-31).
 // GPRO's recorded values of a driven qualifying lap as form fields (null when not driven).
 function drivenSessionFields(doc, n) {
 if (!sessionLapDriven(doc, n)) return null;
 const head = Array.from(doc.querySelectorAll('th,td')).find((c) => c.textContent.replace(/\s+/g, ' ').trim() === `Qualify ${n} lap data`);
 const table = head && head.closest('table');
 const row = table && Array.from(table.querySelectorAll('tr')).find((tr) => /\d+:\d{2}\.\d{3}s/.test(tr.textContent));
 if (!row) return null;
 // Read cell by cell (textContent runs the cells together): numbers in column order (setup, then
 // Q2's fuel), the compound, and the risk text.
 const cells = Array.from(row.cells).map((c) => c.textContent.replace(/\s+/g, ' ').trim());
 const nums = cells.filter((c) => /^\d+$/.test(c));
 const tyre = (cells.join(' ').match(/Extra Soft|Soft|Medium|Hard|Rain/) || [])[0];
 const risk = cells.find((c) => QUAL_RISK_OPTIONS.indexOf(c) !== -1);
 if (nums.length < 6 || !tyre) return null;
 const fields = { FWing: nums[0], RWing: nums[1], Engine: nums[2], Brakes: nums[3], Gear: nums[4], Suspension: nums[5], Tyres: { text: tyre } };
 if (risk) fields.Risk = { text: risk };
 if (n === 2 && nums[6]) fields.Fuel = nums[6];
 if (n === 1) fields.TypeLap = 'Qualify';
 return fields;
 }
 function mirrorDrivenSession(doc, n) {
 const fields = drivenSessionFields(doc, n);
 if (fields) fillForm({ form: 'formQual', fields }, doc);
 }
 function sessionLapDriven(doc, n) {
 const txt = (doc.body ? doc.body.textContent : '').replace(/\s+/g, ' ');
 const i = txt.indexOf(`Qualify ${n} lap data`);
 if (i < 0) return false;
 const seg = txt.slice(i, i + 140);
 return !/No (qualify|practice) laps done/i.test(seg) && /\d+:\d{2}\.\d{3}s/.test(seg);
 }
 const DRIVER_TRAINED_RE = /able to train your driver again after the next race/i;
 function buttonEnabled(doc, name) { const b = doc.querySelector(`[name="${name}"]`); return !!b && !b.disabled; }
 const STEP_DONE_CHECKS = {
 q1: async (r) => drivenMatchesPlan(await fetchDoc('Qualify.asp'), 1, r),
 q2: async (r) => drivenMatchesPlan(await fetchDoc('Qualify2.asp'), 2, r),
 car: async () => buttonEnabled(await fetchDoc('UpdateCar.asp'), 'btnUndoUpdateCar'),
 driverTrain: async () => DRIVER_TRAINED_RE.test((await fetchDoc('TrainingSession.asp')).body.textContent || ''),
 facilities: async () => buttonEnabled(await fetchDoc('StaffAndFacilities.asp'), 'btnUndoFacilitiesUpdate'),
 };
 // Driven AND with the numbers the plan posted (setup, Q2 fuel) - a lap driven on other values is not
 // "done as planned". Without the plan's fields (an older stored run) driven is enough.
 function drivenMatchesPlan(doc, n, r) {
 const got = drivenSessionFields(doc, n);
 if (!got) return sessionLapDriven(doc, n);
 const want = (r && r.fields) || {};
 const bad = ['FWing', 'RWing', 'Engine', 'Brakes', 'Gear', 'Suspension', 'Fuel'].filter((k) => want[k] != null && typeof want[k] !== 'object' && got[k] != null && +got[k] !== +want[k]);
 if (bad.length) logError(`Q${n} driven on other values than planned`, bad.map((k) => `${k} ${got[k]}≠${want[k]}`).join(', '));
 return !bad.length;
 }
 async function verifyPost(step, r) {
 if (STEP_DONE_CHECKS[step.key]) return STEP_DONE_CHECKS[step.key](r);
 if (step.key === 'race' && r.fields) {
 const form = (await fetchDoc('RaceSetup.asp')).forms.formQual;
 if (!form) return false;
 return Object.keys(r.fields).every((k) => { const el = form.elements[k]; const v = r.fields[k]; return !el || typeof v === 'object' || String(el.value) === String(v); });
 }
 if (step.key === 'sponsorAnswer' || step.key === 'sponsorStart') {
 const d = await fetchDoc(step.url);
 if (step.key === 'sponsorStart') return !d.querySelector('[name="btnStartNego"]');
 // Answered = no question waiting, or a different one now.
 return !d.querySelector('input[name="answer"]') || !(r.meta && r.meta.question && (d.body.textContent || '').indexOf(r.meta.question) !== -1);
 }
 if (step.key === 'testing' && r.meta && r.meta.lapsDone != null) {
 const t = parseTestingDOM(await fetchDoc('Testing.asp'));
 return !!(t && t.session && t.session.lapsDone > r.meta.lapsDone);
 }
 return true; // staff training: GPRO shows no reliable read-back; the result page message is logged
 }

 // Fresh data before any run: next race + deadlines, driver/track/suppliers/staff/testing pages,
 // standings, and a trickle of race history. Returns the next race, or null (logged) when there's
 // nothing a run may do (next race unreadable, or qualifying closed).
 async function pilotRefresh(log, status) {
 status('Refreshing data');
 const homeHtml = await fetchPageHTML('gpro.asp');
 const next = parseNextRace(homeHtml);
 if (next) GM_setValue('gpro_next_race', JSON.stringify(next));
 const homeDoc = new DOMParser().parseFromString(homeHtml, 'text/html');
 await backgroundCaptureAuxPages(homeDoc).catch((e) => logError('aux capture', e.message));
 await pause(PILOT_FETCH_GAP_MS);
 await captureStandings(homeDoc).catch((e) => logError('standings capture', e.message));
 status('Race log');
 await harvestRaceHistory(log, PILOT_HARVEST_PER_RUN).catch((e) => log(`⚠ Race log: ${e.message}`));
 if (!next) { log('⚠ Could not read the next race off gpro.asp — nothing submitted.'); return null; }
 if (next.qualiClose && Date.now() > next.qualiClose - 10 * 60000) { log(`⏳ Qualifying for S${next.season} R${next.race} is closed — waiting for the next race.`); return null; }
 return next;
 }

 // ---- "Run now": drive THIS tab through the pages and press the game's own buttons ----
 // The user's own flow (2026-10-31): open the page, fill it, press Drive lap / Confirm settings /
 // Update car / Train ..., then the next page. Hidden-frame posts weren't proven to register (the
 // first one drove no lap), so the interactive run does exactly that in the visible tab: each page
 // load continues the run (state in GM `gpro_tabrun`), fills from the page's own plan, clicks the
 // page's real button (dialogs answered/captured), and on the page the post returns verifies the
 // result from GPRO before moving on. Background passes still use hidden frames (they can't take
 // over a tab the user is browsing), with the same verification.
 const TABRUN_KEY = 'gpro_tabrun';
 const TABRUN_MAX_MS = 10 * 60000;
 function tabRunState() { try { return JSON.parse(GM_getValue(TABRUN_KEY, 'null')); } catch (e) { return null; } }
 function saveTabRun(r) { GM_setValue(TABRUN_KEY, r ? JSON.stringify(r) : 'null'); }
 function tabRunGo(url) { location.href = `/${getLang()}/${url}`; }
 async function startTabRun(status) {
 const next = await pilotRefresh(pilotLog, status);
 if (!next) return false;
 const st = pilotState();
 const queue = [];
 for (const x of PILOT_STEPS.filter((y) => st.steps[y.key])) {
 if (!x.resolve) { queue.push({ key: x.key, plan: x.key, url: x.url }); continue; }
 const jobs = await x.resolve(pilotLog).catch((e) => { pilotLog(`⚠ ${x.label.split(' —')[0]}: ${e.message}`); return []; });
 if (!jobs.length) { st.done[next.key] = st.done[next.key] || {}; st.done[next.key][x.key] = { at: Date.now(), skipped: true }; savePilotState(st); }
 jobs.forEach((j) => queue.push(j));
 }
 if (!queue.length) { pilotLog('Nothing to do — every switched-on step is done or has nothing to act on.'); return false; }
 // The installed version is logged so a stale Tampermonkey copy is visible (2026-11-11: a bug fixed
 // in the repo kept firing because the installed copy was older).
 pilotLog(`▶ Run started for S${next.season} R${next.race}: ${queue.length} step${queue.length !== 1 ? 's' : ''} (script v${(typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '?'})`);
 saveTabRun({ key: next.key, queue, idx: 0, stage: 'open', started: Date.now(), repeats: 0 });
 tabRunGo(queue[0].url);
 return true;
 }
 function tabRunAdvance(r) {
 Object.assign(r, { idx: r.idx + 1, stage: 'open', repeats: 0, fields: null, meta: null, sig: null, summary: null });
 if (r.idx >= r.queue.length) {
 saveTabRun(null);
 pilotLog('🏁 Run finished');
 tabRunGo('gpro.asp');
 return;
 }
 saveTabRun(r);
 tabRunGo(r.queue[r.idx].url);
 }
 async function tabRunHook() {
 if (IN_AUTO_FRAME || window.top !== window) return;
 const r = tabRunState();
 if (!r) return;
 if (Date.now() - r.started > TABRUN_MAX_MS) { saveTabRun(null); pilotLog('⚠ Run stopped: it ran past 10 minutes'); return; }
 const job = r.queue[r.idx];
 const key = job && job.plan;
 const owner = job && PILOT_STEPS.find((x) => x.key === job.key);
 if (!owner) { saveTabRun(null); return; }
 // The step as the rest of this hook sees it: its plan key and its (possibly page-specific) URL.
 const step = Object.assign({}, owner, { key, url: job.url });
 const name = owner.label.split(' —')[0];
 const st = pilotState();
 st.done[r.key] = st.done[r.key] || {};
 const doneFor = st.done[r.key];
 if (r.stage === 'submitted') {
 // This is the page GPRO returned after the click.
 if (key === 'q1' && !r.dryAnswered && document.querySelector('select#DryTyres, select[name="DryTyres"]')) {
 r.dryAnswered = true; saveTabRun(r);
 const dryName = Object.keys(TYRE_CODES).find((n) => TYRE_CODES[n] === (r.meta && r.meta.dryTyres));
 if (answerDryTyresScreen(document, r.meta)) { pilotLog(`· Q1 on Rain: dry compound for Q2/race set to ${dryName}`); return; }
 pilotLog('⚠ Q1: GPRO asked for the dry compound but the advisor has none — choose it on the page'); return tabRunAdvance(r);
 }
 await pause(PILOT_FETCH_GAP_MS);
 const ok = await verifyPost(step, { fields: r.fields, meta: r.meta }).catch(() => false);
 if (ok) {
 doneFor[owner.key] = { at: Date.now(), sig: r.sig }; savePilotState(st);
 pilotLog(`✅ ${name}: ${r.summary}`);
 if (step.repeat && r.repeats + 1 < step.repeat) { r.repeats++; r.stage = 'open'; saveTabRun(r); tabRunGo(step.url); return; }
 } else {
 const msgEl = Array.from(document.querySelectorAll('.error, .errormsg, .notice, .warning, font[color], .alert, p, td'))
 .map((e) => e.textContent.replace(/\s+/g, ' ').trim()).find((t) => t.length > 8 && t.length < 220 && /(not |can't|cannot|error|invalid|must|already|only|first)/i.test(t));
 pilotLog(`⚠ ${name}: pressed the button but GPRO doesn't show it saved${msgEl ? ` — page says: "${msgEl}"` : ''}`);
 }
 return tabRunAdvance(r);
 }
 if ((location.pathname.split('/').pop() + location.search).toLowerCase() !== step.url.toLowerCase()) { tabRunGo(step.url); return; }
 // On the step's page, freshly rendered.
 const prev = doneFor[key];
 if (prev && !step.repeat && !owner.everyRun) {
 const really = prev.skipped || !STEP_DONE_CHECKS[key] || await STEP_DONE_CHECKS[key]().catch(() => true);
 if (really) return tabRunAdvance(r);
 pilotLog(`↻ ${name}: logged as done but GPRO doesn't show it — doing it now`);
 }
 if (key === 'q2' && !(await STEP_DONE_CHECKS.q1().catch(() => false))) { pilotLog('⏳ Q2 waits until Q1 has been driven.'); return tabRunAdvance(r); }
 if (key === 'race' && !(await STEP_DONE_CHECKS.q2().catch(() => false))) { pilotLog('⏳ Race setup waits until Q2 has been driven.'); return tabRunAdvance(r); }
 const plan = PAGE_PLANS[key];
 if (!plan) { pilotLog(`⚠ ${name}: the advisor computed no plan on this page`); return tabRunAdvance(r); }
 if (plan.skip) {
 pilotLog(`· ${name}: ${plan.skip}`);
 doneFor[owner.key] = { at: Date.now(), skipped: true }; savePilotState(st);
 return tabRunAdvance(r);
 }
 const f = fillForm(plan, document);
 if (f.error || f.missing.length) { pilotLog(`⚠ ${name}: ${f.error || `couldn't set ${f.missing.join(', ')}`}`); return tabRunAdvance(r); }
 if (f.invalid && f.invalid.length) { pilotLog(`⚠ ${name}: not posted - outside GPRO's limits: ${f.invalid.join(', ')}`); return tabRunAdvance(r); }
 if (f.unmatched && f.unmatched.length) { pilotLog(`⚠ ${name}: not posted - the form doesn't hold the plan after filling: ${f.unmatched.map((d) => `${d.name} ${d.page}≠${d.plan}`).join(', ')}`); return tabRunAdvance(r); }
 const btn = planSubmitButton(f.form, plan.submit);
 if (!btn || btn.disabled) { pilotLog(`⚠ ${name}: the page's "${(btn && btn.value) || plan.submit}" button is ${btn ? 'disabled' : 'missing'}`); return tabRunAdvance(r); }
 Object.assign(r, { stage: 'submitted', fields: plan.fields, meta: plan.meta || null, sig: plan.sig, summary: plan.summary });
 saveTabRun(r);
 const dialogs = [];
 try {
 const pageWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
 pageWin.alert = (m) => { dialogs.push(String(m)); };
 pageWin.confirm = (m) => { dialogs.push(String(m)); return true; };
 } catch (e) { logError('dialog override failed', e); }
 await pause(600); // let the user see the filled form before the click
 btn.click();
 const stuck = setTimeout(() => {
 r.stage = 'open';
 pilotLog(`⚠ ${name}: the page didn't submit${dialogs.length ? ': ' + dialogs.join(' / ').replace(/\s+/g, ' ').slice(0, 200) : ''}`);
 tabRunAdvance(r);
 }, 10000);
 window.addEventListener('pagehide', () => clearTimeout(stuck));
 }

 // ---- the run ----
 let pilotRunning = false;
 async function runAutoPilot({ dryRun = false, status = () => {}, say = () => {} } = {}) {
 if (pilotRunning || IN_AUTO_FRAME) return;
 pilotRunning = true;
 const log = (m) => { say(m); if (!dryRun) pilotLog(m); };
 try {
 if (!dryRun) { const st0 = pilotState(); st0.lastRun = Date.now(); savePilotState(st0); }
 const next = await pilotRefresh(log, status);
 if (!next) return;
 const st = pilotState();
 const doneFor = st.done[next.key] || {};
 for (const step of PILOT_STEPS) {
 if (!dryRun && !st.steps[step.key]) continue;
 let prev = doneFor[step.key];
 const name = step.label.split(' —')[0];
 if (step.resolve) {
 // Page-specific jobs (e.g. one per sponsor) - checked every run, not once per race.
 status(name);
 const jobs = await step.resolve(log).catch((e) => { log(`⚠ ${name}: ${e.message}`); return []; });
 for (const job of jobs) {
 const js = { key: job.plan, url: job.url, label: step.label };
 await pause(PILOT_FETCH_GAP_MS);
 const r = await runFrameStep(js, dryRun);
 if (!r.ok) { log(`⚠ ${name}: ${r.msg}`); continue; }
 if (r.skipped || r.preview) { log(`${r.preview ? '👁' : '·'} ${name}: ${r.msg}`); continue; }
 await pause(PILOT_FETCH_GAP_MS);
 if (!(await verifyPost(js, r).catch(() => false))) { log(`⚠ ${name}: posted from the background, but GPRO doesn't show it saved — use Run now`); continue; }
 log(`✅ ${name}: ${r.msg}`);
 }
 if (!dryRun) doneFor[step.key] = { at: Date.now(), skipped: !jobs.length };
 continue;
 }
 if (!dryRun && prev) {
 // A stored "done" is re-checked where GPRO shows it (a v6.30 Q1 was logged done but never driven).
 if (!prev.skipped && STEP_DONE_CHECKS[step.key] && !(await STEP_DONE_CHECKS[step.key]().catch(() => true))) {
 log(`↻ ${name}: logged as done but GPRO doesn't show it — trying again`);
 delete doneFor[step.key]; prev = null;
 } else continue;
 }
 if (!dryRun && step.key === 'q2' && !(await STEP_DONE_CHECKS.q1().catch(() => false))) { log('⏳ Q2 waits until Q1 has been driven.'); continue; }
 if (!dryRun && step.key === 'race' && !(await STEP_DONE_CHECKS.q2().catch(() => false))) { log('⏳ Race setup waits until Q2 has been driven.'); continue; }
 status(name);
 await pause(PILOT_FETCH_GAP_MS);
 let r = await runFrameStep(step, dryRun);
 // Testing drives one stint per post; keep going while the plan still says drive (wear, laps
 // and cash are re-checked by the frame's fresh render before every stint).
 if (step.repeat && !dryRun && r.ok && !r.skipped) {
 const stints = [r.msg];
 for (let k = 1; k < step.repeat; k++) {
 await pause(PILOT_FETCH_GAP_MS);
 const more = await runFrameStep(step, false);
 if (!more.ok || more.skipped) break;
 stints.push(more.msg);
 }
 r = Object.assign({}, r, { msg: `${stints.length} stint${stints.length !== 1 ? 's' : ''} (${stints.join('; ')})` });
 }
 if (!r.ok) { log(`⚠ ${step.label.split(' —')[0]}: ${r.msg}`); continue; }
 if (r.skipped) { log(`· ${step.label.split(' —')[0]}: ${r.msg}`); if (!dryRun) { doneFor[step.key] = { at: Date.now(), skipped: true }; } continue; }
 if (dryRun) { log(`👁 ${name}: ${r.msg}`); continue; }
 await pause(PILOT_FETCH_GAP_MS);
 const really = await verifyPost(step, r).catch(() => false);
 if (!really) { log(`⚠ ${name}: posted from the background, but GPRO doesn't show it saved${r.pageMsg ? ` — page said: "${r.pageMsg}"` : ''} — use Run now`); continue; }
 doneFor[step.key] = { at: Date.now(), sig: r.sig };
 log(`✅ ${name}: ${r.msg}${r.pageMsg ? ` (GPRO: "${r.pageMsg}")` : ''}`);
 }
 if (!dryRun) { const st2 = pilotState(); st2.done[next.key] = doneFor; savePilotState(st2); }
 } finally {
 pilotRunning = false;
 status(null);
 }
 }

 // Downloads everything the tool has learned (race log, autopilot state, captured pages) as one
 // JSON - save it into this repo's data/ folder (gitignored) so a later session can re-fit models.
 function exportPilotData() {
 const pages = {};
 ['/Practice', '/TrackProfile', '/DriProfile', '/TyreSuppliers', '/UpdateCar', '/Testing', '/StaffAndFacilities', '/TDProfile', '/NegOverview', '/Menu'].forEach((ep) => { const s = getStaleData(ep); if (s) pages[ep] = s; });
 const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), version: typeof GM_info !== 'undefined' && GM_info.script ? GM_info.script.version : '', raceLog: getRaceLog(), autopilot: pilotState(), pages, car: getCachedCarData() }, null, 1)], { type: 'application/json' });
 const a = document.createElement('a');
 a.href = URL.createObjectURL(blob); a.download = `gpro-data-${new Date().toISOString().slice(0, 10)}.json`;
 document.body.appendChild(a); a.click(); a.remove();
 }

 function nextRaceInfo() { try { return JSON.parse(GM_getValue('gpro_next_race', 'null')); } catch (e) { return null; } }
 function pilotProgress(st) {
 const next = nextRaceInfo();
 const doneFor = (next && st.done[next.key]) || {};
 const on = PILOT_STEPS.filter((s) => st.steps[s.key]);
 return { key: next && next.key, total: on.length, done: on.filter((s) => doneFor[s.key]).length };
 }

 // ---- dock (bottom-left pill; Alt+A) ----
 const pilotDock = (() => {
 let root = null, toastTimer = null;
 const CSS = `:host{all:initial}*{box-sizing:border-box;margin:0}
.r{--bg:${PALETTE.bg};--bg2:${PALETTE.bgCard};--fg:${PALETTE.text};--mut:${PALETTE.textDim};--line:${PALETTE.border};--acc:${VERDICT.good};--warn:${VERDICT.warn};--bad:${VERDICT.bad};font:12px/1.45 system-ui,sans-serif;color:var(--fg)}
button{font:inherit;color:inherit;cursor:pointer}
.pill{position:fixed;left:14px;bottom:14px;z-index:2147483646;height:34px;padding:0 12px 0 10px;border-radius:17px;border:1px solid var(--line);background:var(--bg);font-weight:700;display:flex;align-items:center;gap:7px;box-shadow:0 6px 20px rgba(0,0,0,.35)}
.pill i{width:8px;height:8px;border-radius:50%;background:var(--mut)}.pill.on i{background:var(--acc)}.pill.pend i{background:var(--warn)}.pill.busy i{background:var(--warn);animation:p 1s infinite}.pill.err i{background:var(--bad)}
.pill span{font-weight:500;color:var(--mut);max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@keyframes p{50%{opacity:.25}}
.pan{position:fixed;left:14px;bottom:56px;z-index:2147483647;width:min(370px,calc(100vw - 28px));max-height:min(600px,calc(100vh - 80px));background:var(--bg);border:1px solid var(--line);border-radius:14px;box-shadow:0 14px 40px rgba(0,0,0,.45);display:none;flex-direction:column;overflow:hidden}
.pan.open{display:flex}.hd{display:flex;align-items:center;gap:8px;padding:11px 12px 9px 14px;border-bottom:1px solid var(--line)}.hd b{font-size:13px;flex:1}
.x{border:0;background:none;color:var(--mut);font-size:14px}.bd{overflow:auto}
.sec{padding:9px 14px;border-bottom:1px solid var(--line)}.sec:last-child{border:0}
.h{font-size:10.5px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:var(--mut);margin-bottom:6px}
.row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:3px 0}
.sw{position:relative;width:30px;height:17px;border-radius:9px;border:0;background:var(--line);flex:none}
.sw::after{content:"";position:absolute;top:2px;left:2px;width:13px;height:13px;border-radius:50%;background:#fff;transition:transform .12s}
.sw.on{background:var(--acc)}.sw.on::after{transform:translateX(13px)}
.btns{display:flex;gap:6px;margin-top:6px}.btn{flex:1;border:1px solid var(--line);background:var(--bg2);border-radius:8px;padding:7px 8px;font-weight:600}
.btn.pri{background:var(--acc);border-color:var(--acc);color:#fff}.btn:disabled{opacity:.5;cursor:default}
.ck{display:flex;gap:7px;padding:2px 0}.ck b{width:14px;text-align:center}.ok{color:var(--acc)}.no{color:var(--mut)}
.lg{font-size:11px;color:var(--mut);padding:2px 0;border-top:1px dashed var(--line)}.lg:first-child{border:0}.lg em{font-style:normal;color:var(--fg)}
.note{font-size:10.5px;color:var(--mut)}
.toast{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);background:#15191d;color:#fff;padding:8px 13px;border-radius:9px;font-size:11.5px;z-index:2147483647;display:none;max-width:80vw}.toast.on{display:block}`;
 const ago = (t) => { if (!t) return 'never'; const m = Math.round((Date.now() - t) / 6e4); return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
 function mount() {
 if (root || IN_AUTO_FRAME || window.top !== window) return;
 const host = document.createElement('div');
 host.id = 'gpro-pilot-host';
 document.body.appendChild(host);
 root = host.attachShadow({ mode: 'open' });
 root.innerHTML = `<style>${CSS}</style><div class="r"><button class="pill" title="GPRO Autopilot (Alt+A)"><i></i>GPRO<span></span></button><div class="pan"><div class="hd"><b>Autopilot</b><button class="x" data-a="close">✕</button></div><div class="bd"></div></div><div class="toast"></div></div>`;
 root.addEventListener('click', onClick);
 document.addEventListener('keydown', (e) => { if (e.altKey && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); toggle(); } });
 refresh();
 }
 function toggle(open) {
 const pan = root.querySelector('.pan');
 const want = open == null ? !pan.classList.contains('open') : open;
 pan.classList.toggle('open', want);
 if (want) render();
 }
 function render() {
 const st = pilotState();
 const sw = (key, label, on) => `<div class="row"><span>${label}</span><button class="sw ${on ? 'on' : ''}" data-sw="${key}"></button></div>`;
 const next = nextRaceInfo();
 const doneKey = next ? next.key : null;
 const doneFor = (doneKey && st.done[doneKey]) || {};
 const ck = (step) => { const d = doneFor[step.key]; return `<div class="ck"><b class="${d ? 'ok' : 'no'}">${d ? '✓' : '•'}</b><span>${esc(step.label.split(' —')[0])}${d ? ` — ${d.skipped ? 'nothing to do' : ago(d.at)}` : ''}</span></div>`; };
 const pagePlans = Object.keys(PAGE_PLANS).filter((k) => !PAGE_PLANS[k].skip);
 root.querySelector('.bd').innerHTML = `
<div class="sec"><div class="h">Switches</div>
${sw('prefill', 'Pre-fill the form on Q1/Q2/race/car/staff/training pages I open (nothing is submitted)', st.prefill !== false)}
${sw('enabled', '<b>Autopilot</b> — runs in the background on any GPRO page', !!st.enabled)}
${PILOT_STEPS.map((s) => sw('step:' + s.key, esc(s.label), !!st.steps[s.key])).join('')}
<div class="note" style="margin-top:4px;">Every action uses the advisor's own recommendation. Spending never goes below $${(PILOT_CASH_RESERVE / 1e6).toFixed(0)}M cash (own safety floor). Testing follows the league timing in gpro-data.js testingPolicy.</div></div>
<div class="sec"><div class="h">${doneKey ? `Next race S${esc(doneKey.replace('-', ' R'))}${next.track ? ' · ' + esc(next.track) : ''}` : 'Next race (run once to read it)'}</div>${PILOT_STEPS.map(ck).join('')}
<div class="note" style="margin-top:4px;">✓ = done for this race (or nothing needed). Pill: green = every switched-on step done, amber = some still to do, red = last action failed.</div></div>
<div class="sec">${tabRunState() ? `<div class="btns" style="margin-top:0;"><button class="btn" data-a="stop">■ Stop the run in progress</button></div>` : ''}<div class="btns"${tabRunState() ? '' : ' style="margin-top:0;"'}><button class="btn pri" data-a="run">Run now</button><button class="btn" data-a="preview">Preview</button></div>
<div class="note" style="margin-top:4px;">Run now drives this tab page by page and presses the game's own buttons (Drive lap, Confirm settings, …). Preview only fills hidden copies.</div>
${pagePlans.length ? `<div class="btns"><button class="btn" data-a="fill">Fill this page's form</button></div>` : ''}
<div class="btns"><button class="btn" data-a="export">Export data (${getRaceLog().length} races)</button></div></div>
<div class="sec"><div class="h">Activity</div>${st.log.slice(-14).reverse().map((l) => `<div class="lg"><em>${esc(ago(l.t))}</em> · ${esc(l.msg)}</div>`).join('') || '<div class="lg">Nothing yet.</div>'}</div>`;
 }
 // Pill = the next race's progress: grey off, amber steps still to do, green every switched-on
 // step done (or had nothing to do) for that race, red when the last entry is a warning.
 function refresh() {
 if (!root) return;
 const st = pilotState();
 const pill = root.querySelector('.pill');
 const p = pilotProgress(st);
 pill.classList.toggle('on', !!st.enabled && p.total > 0 && p.done === p.total);
 pill.classList.toggle('pend', !!st.enabled && p.done < p.total);
 const last = st.log[st.log.length - 1];
 pill.classList.toggle('err', !!(last && last.msg.indexOf('⚠') === 0 && Date.now() - last.t < 6 * 3600e3));
 pill.querySelector('span').textContent = st.enabled && p.key ? `R${p.key.split('-')[1]} ${p.done}/${p.total}` : (st.enabled ? '' : 'off');
 if (root.querySelector('.pan').classList.contains('open')) render();
 }
 function status(msg) {
 if (!root) return;
 const pill = root.querySelector('.pill');
 pill.classList.toggle('busy', !!msg);
 if (msg) pill.querySelector('span').textContent = msg + '…';
 else refresh();
 }
 function toast(msg, isErr) {
 if (!root) return;
 const t = root.querySelector('.toast');
 t.textContent = msg; t.classList.add('on');
 root.querySelector('.pill').classList.toggle('err', !!isErr);
 clearTimeout(toastTimer);
 toastTimer = setTimeout(() => t.classList.remove('on'), 6000);
 }
 async function run(dryRun) {
 const btns = root.querySelectorAll('[data-a="run"],[data-a="preview"]');
 if (!dryRun) {
 btns.forEach((b) => { b.disabled = true; });
 try { if (!(await startTabRun(status))) { toast('Nothing to run — see Activity'); btns.forEach((b) => { b.disabled = false; }); render(); } }
 catch (e) { toast('⚠ ' + e.message, true); btns.forEach((b) => { b.disabled = false; }); }
 return;
 }
 btns.forEach((b) => { b.disabled = true; });
 const lines = [];
 try {
 await runAutoPilot({ dryRun, status, say: (m) => lines.push(m) });
 if (dryRun) { const st = pilotState(); lines.forEach((m) => st.log.push({ t: Date.now(), msg: m })); savePilotState(st); }
 const bad = lines.filter((l) => l.indexOf('⚠') === 0);
 toast(bad.length ? bad.join(' · ') : dryRun ? 'Preview done — nothing was submitted' : (lines.filter((l) => l.indexOf('✅') === 0).length ? 'Done — see Activity' : 'Nothing to do'), !!bad.length);
 } catch (e) { toast('⚠ ' + e.message, true); }
 btns.forEach((b) => { b.disabled = false; });
 render();
 }
 function onClick(e) {
 const t = e.target.closest('button');
 if (!t) return;
 if (t.classList.contains('pill')) return toggle();
 if (t.dataset.sw) {
 const st = pilotState();
 if (t.dataset.sw === 'enabled') st.enabled = !st.enabled;
 else if (t.dataset.sw === 'prefill') st.prefill = st.prefill === false;
 else { const k = t.dataset.sw.slice(5); st.steps[k] = !st.steps[k]; }
 savePilotState(st);
 refresh();
 return;
 }
 if (t.dataset.a === 'close') return toggle(false);
 if (t.dataset.a === 'run') return run(false);
 if (t.dataset.a === 'preview') return run(true);
 if (t.dataset.a === 'export') return exportPilotData();
 if (t.dataset.a === 'stop') { saveTabRun(null); pilotLog('■ Run stopped by you'); return render(); }
 if (t.dataset.a === 'fill') {
 const msgs = Object.keys(PAGE_PLANS).filter((k) => !PAGE_PLANS[k].skip).map((k) => {
 const r = fillForm(PAGE_PLANS[k], document);
 return r.error ? `⚠ ${r.error}` : r.missing.length ? `⚠ couldn't set ${r.missing.join(', ')}` : (r.invalid && r.invalid.length) ? `⚠ outside GPRO's limits: ${r.invalid.join(', ')} — fix before pressing the button` : `Filled ${r.set.length} fields — check them, then press the game's own button`;
 });
 toast(msgs.join(' · '), msgs.some((m) => m.indexOf('⚠') === 0));
 }
 }
 // Background pass: on any top-level GPRO page except the ones whose forms it fills (so it never
 // overwrites what the user is editing), at most every PILOT_RUN_EVERY_MIN minutes.
 function background(page) {
 const st = pilotState();
 if (!st.enabled || IN_AUTO_FRAME) return;
 if (['qualify1', 'qualify2', 'raceSetup', 'updateCar', 'staff', 'training', 'testing'].indexOf(page) !== -1) return;
 // (testing is a form page too - never auto-run while the user is on it)
 if (Date.now() - (st.lastRun || 0) < PILOT_RUN_EVERY_MIN * 60000) return;
 runAutoPilot({ status, say: (m) => { if (m.indexOf('✅') === 0 || m.indexOf('⚠') === 0) toast(m, m.indexOf('⚠') === 0); } })
 .then(refresh).catch((e) => toast('⚠ ' + e.message, true));
 }
 return { mount, refresh, background };
 })();

 // ============================================================
 // RENDER: RACE LOG (RaceAnalysis.asp)
 // ============================================================
 // Captures the race on view into the race log (see RACE LOG + SELF-CALIBRATION) and shows how the
 // tool's predictions compared with what happened. Kept short: capture status, part wear vs
 // prediction, per-stint fuel/tyres, calibration status, Copy/Import.
 function renderRaceAnalysis() {
 const rec = parseRaceAnalysisText(document.body ? document.body.innerText : '');
 let h = '';
 if (!rec) {
 h += mkRec('Couldn\'t read this race analysis (the text parser hasn\'t matched this page layout). Nothing was logged - please send a screenshot so the parser can be fixed.', 'warn');
 } else {
 saveRaceRecord(rec);
 const sumHref = raceSummaryHref(document);
 if (sumHref) {
 fetchPageHTML(sumHref).then((html) => {
 const field = parseRaceSummaryDoc(new DOMParser().parseFromString(html, 'text/html'));
 if (!field) return;
 const stored = getRaceLog().find((r) => r.season === rec.season && r.race === rec.race);
 if (stored) { stored.field = field; saveRaceRecord(stored); }
 const box = document.getElementById('gpro-field-report');
 if (box) box.innerHTML = fieldReportHtml(Object.assign({}, rec, { field }));
 }).catch((e) => logError('race summary fetch failed:', e.message));
 }
 h += '<div id="gpro-field-report"></div>';
 {
 const stored = getRaceLog().find((x) => x.season === rec.season && x.race === rec.race);
 if (stored) h += raceReviewHtml(Object.assign({}, stored, { rainEvidence: stored.rainEvidence || rec.rainEvidence }));
 }
 h += mkRec(`✅ Logged S${rec.season} R${rec.race} ${esc(rec.track)}${rec.startPos ? ` — P${rec.startPos} → P${rec.finishPos}` : ''}. ${rec.lapRows.length ? '' : 'Lap table not read (fuel/tyre stints may be incomplete).'}`, 'good');
 const rows = racePartWearRatios(rec);
 if (rows) {
 let t = '<table style="width:100%;border-collapse:collapse;font-size:10px;"><tr style="color:#60a5fa;font-weight:700;"><td>Part</td><td style="text-align:center;">Lvl</td><td style="text-align:center;">Wear</td><td style="text-align:center;">GAPP pred</td><td style="text-align:center;">Obs/pred</td></tr>';
 rows.forEach((r) => {
 const c = r.ratio == null ? '#6b7280' : Math.abs(r.ratio - 1) <= 0.1 ? VERDICT.good : VERDICT.warn;
 t += `<tr><td style="color:#d1d5db;">${r.name}</td><td style="text-align:center;color:#9ca3af;">L${r.lvl}</td><td style="text-align:center;color:#f9fafb;">${r.obs}%</td><td style="text-align:center;color:#9ca3af;">${r.pred.toFixed(1)}%</td><td style="text-align:center;color:${c};">${r.ratio == null ? '—' : r.ratio.toFixed(2) + '×'}</td></tr>`;
 });
 t += '</table>';
 h += mkSection('Part wear vs prediction', t + `<span style="font-size:9px;color:#6b7280;">Prediction = GAPP track wear × level factor^CTR (${(rec.risks && rec.risks.clearDry) || 0}) × driver factor, before any calibration.</span>`);
 } else {
 h += mkRec(`No GAPP wear data for ${esc(rec.track)} - part wear logged but not compared.`, 'info');
 }
 const st = raceStints(rec);
 if (st.length) {
 let t = '<table style="width:100%;border-collapse:collapse;font-size:10px;"><tr style="color:#60a5fa;font-weight:700;"><td>Stint</td><td>Tyre</td><td style="text-align:center;">Fuel</td><td style="text-align:center;">L/lap</td><td style="text-align:center;">Tyre left</td></tr>';
 st.forEach((s) => {
 t += `<tr><td style="color:#d1d5db;">L${s.from}–${s.to}</td><td style="color:#d1d5db;">${esc(s.compound || '?')}</td><td style="text-align:center;color:#9ca3af;">${s.fuelIn != null ? s.fuelIn + 'L' : '?'}${s.boostLaps ? ` ⚡${s.boostLaps}` : ''}</td><td style="text-align:center;color:#f9fafb;">${s.fuelUsed != null ? (s.fuelUsed / s.laps).toFixed(2) : '—'}</td><td style="text-align:center;color:#f9fafb;">${s.tyreEnd != null ? s.tyreEnd + '%' : '—'}${s.tyrePerLap != null ? ` <span style="color:#6b7280;">(${s.tyrePerLap.toFixed(1)}%/lap)</span>` : ''}</td></tr>`;
 });
 t += '</table>';
 h += mkSection('Fuel & tyres per stint', t + '<span style="font-size:9px;color:#6b7280;">L/lap includes boost laps (⚡). Fuel left at a pit is a % of the tank, so mid-race stints can be off by a liter or two.</span>');
 }
 }
 const cal = partWearCalibration();
 const log = getRaceLog();
 const avgTxt = cal.avg != null ? ` Median observed/predicted so far: ${cal.avg.toFixed(2)}×.` : '';
 // v6.46.0 learning ramp: a correction is applied from the first measured race; below
 // MIN_WEAR_CAL_RACES it is blended toward 1.0 by races/MIN_WEAR_CAL_RACES, so every race moves it.
 const rampTxt = (races) => races >= MIN_WEAR_CAL_RACES
 ? 'full correction'
 : `learning ${races}/${MIN_WEAR_CAL_RACES} races — applying ${Math.round(100 * races / MIN_WEAR_CAL_RACES)}% of the measured correction`;
 h += mkSection('Calibration',
 mkRow('Races logged', `${log.length}`) +
 mkRow('Part-wear correction', cal.active ? `<span style="color:${VERDICT.good};">×${(cal.avg != null ? cal.avg : 1).toFixed(2)} measured (${cal.races} dry races — ${rampTxt(cal.races)})</span>` : `<span style="color:${VERDICT.warn};">no dry race with wear data yet</span>`) +
 [['Fuel-rate correction', fuelRateCalibration()], ['Tyre-wear correction', tyreWearCalibration()]].map(([label, c]) => mkRow(label, c.active
 ? `<span style="color:${VERDICT.good};">×${c.factor.toFixed(3)} applied (${c.races} races, ${c.stints} stints — ${rampTxt(c.races)})</span>`
 : `<span style="color:${VERDICT.warn};">no measured stint yet</span>`)).join('') +
 `<div style="font-size:9px;color:#6b7280;margin-top:4px;">Every logged race immediately moves the correction: from race 1 it applies races/${MIN_WEAR_CAL_RACES} of the measured offset, reaching the full median observed/predicted ratio at ${MIN_WEAR_CAL_RACES} races. The same rule applies to fuel (L/km in every fuel plan) and tyres (tyre life in every stop count), dry stints only.${avgTxt}</div>` +
 `<div style="display:flex;gap:6px;margin-top:8px;"><button id="gpro-racelog-copy" style="flex:1;background:#374151;color:#d1d5db;border:none;padding:6px;border-radius:6px;cursor:pointer;font-size:11px;">Copy log (JSON)</button><button id="gpro-racelog-import" style="flex:1;background:#374151;color:#d1d5db;border:none;padding:6px;border-radius:6px;cursor:pointer;font-size:11px;">Import log</button></div>`);
 body(h);
 wireCopyButton(document.getElementById('gpro-racelog-copy'), () => JSON.stringify(getRaceLog(), null, 1));
 document.getElementById('gpro-racelog-import')?.addEventListener('click', () => {
 const raw = prompt('Paste a race log (JSON copied from another browser):');
 if (!raw) return;
 try {
 const recs = JSON.parse(raw);
 if (!Array.isArray(recs)) throw new Error('expected a list of races');
 recs.filter((r) => r && r.season && r.race && Array.isArray(r.finishWear)).forEach(saveRaceRecord);
 renderRaceAnalysis();
 } catch (e) { alert('Import failed: ' + e.message); }
 });
 }

 // ============================================================
 // RENDER: TESTING (Testing.asp)
 // ============================================================
 // Compact GAPP-derived expectations for the current testing track: expected fuel per lap and
 // per-compound stop counts from D.gapp's stopCalc/tyreCalc/fuelTimeCalcConstant (the same model
 // that drives the race stand). If the DOM parser caught completed test stints, each stint's
 // measured fuel/lap is compared against the expected dry figure so the user can see what their
 // own testing data is actually saying.
 // Testing engine. GPRO hides the test-points -> car character point conversion, so this is a
 // rules-based gate, not an optimiser (own heuristic, disclosed in the panel):
 // - league timing from D.testingPolicy (Rookie: only the closing races, to bank CCPs for
 //   Amateur - rules: CCPs carry over minus a cut while Rookie parts reset, and they decay if you
 //   stop; experienced managers: "not a major factor in Rookie or even Amateur", 3-4 levels banked
 //   by Elite) - so from Amateur on it tests every race;
 // - cash: a session costs $1M (rules 4.2) and must leave PILOT_CASH_RESERVE;
 // - wear: no part may be over 90% (rules 4.2) and test wear + next race's predicted wear must stay
 //   <= TEST_WEAR_CEILING on every part - otherwise testing just buys an extra replacement;
 // - laps: up to the session's 100, stints of <= 50 (rules 4.3), Hard tyres so the stint completes,
 //   the testing track's own setup and GAPP fuel for the stint + 5% (never over the tank).
 const TEST_WEAR_CEILING = 95;
 const TEST_SESSION_COST = 1000000;
 // Returns the stint to drive if you test now (`fields`, always computed when data allows - the
 // Testing Advisor shows it for manual testing) plus the autopilot's verdict: `skip` = the first
 // gate that fails (policy/standing/cash/wear), `autoFields` = the wear-limited stint it would drive.
 // ---- testing with an aim + a ledger (v6.42.0, user 2026-11-14: "testing should always have an aim
 // ... keep track of it ... testing also makes parts wear") ----
 // Research priority -> test points per lap on P/H/A: gpro-tools.eu/en/car-testing (linear in laps;
 // 10-lap values / 10): no priority 0.27 each; Top speed / Cornering / Hairpins put 0.65 on Power /
 // Handling / Acceleration and 0.08 on the others; Braking/Overtaking/Chicanes 0.2/0.4 mixes; Test
 // car limits / Setup tuning ~0.02. Test points become R&D -> Engineering -> CCP over the next 3
 // races (wiki Car_Character_Points; gpro-pitwall TestingProjectionService); the rate depends on
 // facilities/staff and is not published - measured below from this manager's own races.
 const TEST_PRIORITY_POINTS = {
 'No special priority': { p: 0.27, h: 0.27, a: 0.27 },
 'Top speed': { p: 0.65, h: 0.08, a: 0.08 }, 'Cornering': { p: 0.08, h: 0.65, a: 0.08 }, 'Hairpins': { p: 0.08, h: 0.08, a: 0.65 },
 'Braking': { p: 0.2, h: 0.4, a: 0.2 }, 'Overtaking': { p: 0.4, h: 0.2, a: 0.2 }, 'Chicanes': { p: 0.2, h: 0.2, a: 0.4 },
 };
 const AXIS_PRIORITY = { p: 'Top speed', h: 'Cornering', a: 'Hairpins' };
 const CCP_LAG_RACES = 3; // wiki: test points reach the car over the next 3 races
 // Car P/H/A explained by part levels alone (D.phaContrib x level, = GAPP profileFactors - reproduces the
 // real S113 R9 car 36/32/34 from its levels to within 0.2).
 function phaFromParts(levels) {
 const pc = D.phaContrib;
 if (!pc || !levels || levels.length !== PART_NAMES.length) return null;
 const out = { p: 0, h: 0, a: 0 };
 PART_NAMES.forEach((n, i) => { const c = pc[n]; if (c) { out.p += c.power * levels[i]; out.h += c.handling * levels[i]; out.a += c.accel * levels[i]; } });
 return out;
 }
 // CCP bank per logged race = the race report's car P/H/A minus what the part levels explain.
 function ccpBankHistory() {
 return getRaceLog().filter((r) => r.carPHA && r.partLevels).map((r) => {
 const parts = phaFromParts(r.partLevels);
 if (!parts) return null;
 return { season: r.season, race: r.race, track: r.track, p: Math.round((r.carPHA.p - parts.p) * 10) / 10, h: Math.round((r.carPHA.h - parts.h) * 10) / 10, a: Math.round((r.carPHA.a - parts.a) * 10) / 10 };
 }).filter(Boolean);
 }
 // Money value of part wear: price of the part at its level x the wear fraction (Heino 'Testing'
 // sheet "Est. Costs", AA25:AA35 = Validation price table x test wear). Prices: D.partCosts.
 function partWearCost(wearPctByIdx, levels) {
 let total = 0;
 PART_NAMES.forEach((n, i) => {
 const lvl = Math.min(9, Math.max(1, levels[i] || 1));
 const price = D.partCosts && D.partCosts[n] ? D.partCosts[n][lvl - 1] : null;
 if (price && wearPctByIdx[i] > 0) total += price * wearPctByIdx[i] / 100;
 });
 return Math.round(total);
 }
 function getTestLog() { try { return JSON.parse(GM_getValue('gpro_test_points_log', '[]')) || []; } catch (e) { return []; } }
 // What testing has done so far: laps/sessions per race, money, measured test points per lap, wear
 // per test lap (UpdateCar read straight after each new Testing reading), CCP bank and the measured
 // CCP per 100 test laps once the 3-race lag has passed.
 function testingLedger() {
 const log = getTestLog();
 const byRace = {};
 log.forEach((e) => { if (!e.race || !e.session) return; const b = byRace[e.race] = byRace[e.race] || { laps: 0 }; b.laps = Math.max(b.laps, e.session.lapsDone || 0); });
 const races = Object.keys(byRace).filter((k) => byRace[k].laps > 0);
 const laps = races.reduce((a, k) => a + byRace[k].laps, 0);
 const wearPerLap = [], pointsPerLap = [];
 for (let i = 1; i < log.length; i++) {
 const a = log[i - 1], b = log[i];
 if (!a.race || a.race !== b.race || !a.session || !b.session) continue;
 const dl = (b.session.lapsDone || 0) - (a.session.lapsDone || 0);
 if (dl <= 0) continue;
 if (a.wear && b.wear && a.wear.length === b.wear.length) wearPerLap.push({ laps: dl, track: b.track || null, perLap: b.wear.map((w, k) => (w - a.wear[k]) / dl), pred: b.predWearPerLap || null });
 const tp = (x) => x.points && x.points.test ? x.points.test.p + x.points.test.h + x.points.test.a : null;
 if (tp(a) != null && tp(b) != null && tp(b) >= tp(a)) pointsPerLap.push((tp(b) - tp(a)) / dl);
 }
 const bank = ccpBankHistory();
 // conversion: CCP gained between the first and the latest logged race / laps tested at least
 // CCP_LAG_RACES races before the latest one
 let rate = null;
 if (bank.length >= 2 && races.length) {
 const first = bank[0], last = bank[bank.length - 1];
 const gain = (last.p + last.h + last.a) - (first.p + first.h + first.a);
 const landed = races.filter((k) => { const [s, r] = k.split('-').map(Number); return s === last.season && r <= last.race - CCP_LAG_RACES + 1 && r > first.race - CCP_LAG_RACES; })
 .reduce((acc, k) => acc + byRace[k].laps, 0);
 if (landed >= 20) rate = { per100: gain / landed * 100, laps: landed, gain };
 }
 const ratios = [];
 wearPerLap.forEach((w) => { if (w.pred) w.perLap.forEach((x, k) => { if (w.pred[k] > 0 && x >= 0) ratios.push(x / w.pred[k]); }); });
 return { races: races.length, laps, cost: races.length * TEST_SESSION_COST, wearPerLap, testWearRatio: ratios.length >= 5 ? medianOf(ratios) : null,
 pointsPerLap: pointsPerLap.length ? medianOf(pointsPerLap) : null, bank, rate };
 }
 // Aim: the axis the remaining calendar needs most relative to what the car has. CCP lands
 // CCP_LAG_RACES races later, so tracks before that don't count; with too few left (end of season,
 // promotion) the whole calendar stands in for next season (tracks repeat with the same P/H/A).
 // Own heuristic.
 function testingAim(car) {
 const cal = D.currentSeasonPHA || [];
 let next = null;
 try { next = JSON.parse(GM_getValue('gpro_next_race', 'null')); } catch (e) { next = null; }
 const from = next && next.race ? next.race + CCP_LAG_RACES : 1;
 let tracks = cal.filter((t) => t.race >= from);
 let scope = `races ${from}-${cal.length ? Math.max(...cal.map((t) => t.race)) : '?'}`;
 if (tracks.length < 3) { tracks = cal; scope = 'the whole calendar (next season - CCP lands after this one ends)'; }
 if (!tracks.length) return null;
 const need = { p: 0, h: 0, a: 0 };
 tracks.forEach((t) => { need.p += t.power || 0; need.h += t.handling || 0; need.a += t.accel || 0; });
 const lv = car ? PART_LVL_KEYS.map((k) => parseInt(car[k]) || 1) : null;
 const have = phaFromParts(lv) || { p: 1, h: 1, a: 1 };
 const tn = need.p + need.h + need.a, th = have.p + have.h + have.a;
 const gap = { p: need.p / tn - have.p / th, h: need.h / tn - have.h / th, a: need.a / tn - have.a / th };
 const axis = Object.keys(gap).sort((x, y) => gap[y] - gap[x])[0];
 const names = { p: 'Power', h: 'Handling', a: 'Acceleration' };
 return { axis, axisName: names[axis], priority: AXIS_PRIORITY[axis], scope, perLap: TEST_PRIORITY_POINTS[AXIS_PRIORITY[axis]],
 why: `${names[axis]}: ${scope} ask for ${Math.round(need[axis] / tn * 100)}% ${names[axis].toLowerCase()} and your car has ${Math.round(have[axis] / th * 100)}%` };
 }

 function calcTestingPlan(testing, league) {
 const out = { skip: null, why: '', warnings: [] };
 const gate = (reason) => { out.warnings.push(reason); if (!out.skip) out.skip = reason; };
 const policy = (D.testingPolicy && league && D.testingPolicy[league]) || null;
 out.why = policy ? policy.note : '';
 let next = null;
 try { next = JSON.parse(GM_getValue('gpro_next_race', 'null')); } catch (e) { next = null; }
 if (!policy) gate(`no testing policy for ${league || 'unknown'} league`);
 else if (next && next.race != null && next.race < policy.fromRace) gate(`${league}: testing starts from race ${policy.fromRace} (next race is ${next.race})`);
 const sess = testing.session;
 if (!sess) { gate('couldn\'t read laps left in this session'); return out; }
 const lapsLeft = sess.lapsMax - sess.lapsDone, stintsLeft = sess.stintsMax - sess.stintsDone;
 if (lapsLeft < 5 || stintsLeft < 1) { gate('this session is used up (100 laps / 10 stints)'); return out; }
 const cash = (getCachedCarData() || {}).cash || 0;
 if (sess.lapsDone === 0 && cash - TEST_SESSION_COST < PILOT_CASH_RESERVE) gate('a session costs $1M and cash would drop below the reserve');
 // Promotion-aware (policy.promotionOnly, Rookie): everything a Rookie manager owns - CCPs included
 // - resets at season end unless promoted (rules 7.2), so testing only pays inside the top 3, and
 // only from money above the 25% tax line (rules 7.3.2: cash over $50M after the reset is taxed);
 // money below it carries into Amateur untaxed and is worth keeping.
 if (policy && policy.promotionOnly) {
 let standing = null;
 try { standing = JSON.parse(GM_getValue('gpro_standing', 'null')); } catch (e) { standing = null; }
 if (!standing) gate(`${league}: standings not read yet (the autopilot reads them each run)`);
 else if (standing.pos > PROMOTION_SPOTS) gate(`${league}: you're P${standing.pos} - only the top ${PROMOTION_SPOTS} are promoted, and a non-promoted Rookie loses its testing points at season end`);
 if (sess.lapsDone === 0 && cash - TEST_SESSION_COST < policy.carryLine) gate(`${league}: cash $${(cash / 1e6).toFixed(1)}M - testing only spends money above $${(policy.carryLine / 1e6).toFixed(0)}M (below it, cash carries into ${policy.nextLeague} untaxed)`);
 }
 let car = mergeWithCachedCarData(getDataDomOnly('/UpdateCar'));
 if (testing.partWear && car) {
 car = Object.assign({}, car);
 PART_NAMES.forEach((n, i) => { const p = testing.partWear[n]; if (p) { car[PART_LVL_KEYS[i]] = p.level; car[PART_WEAR_KEYS[i]] = p.wear; } });
 out.wearSource = 'live (Testing page)';
 } else if (sess.lapsDone > 0) gate('part wear isn\'t readable on the Testing page - no more stints on wear read before this session started');
 const nr = nextRaceInfo() || {};
 const carLocked = !!(car && car.updateLocked && car.updateLockedRace && car.updateLockedRace === nr.key);
 out.carLocked = carLocked;
 const driver = getDataDomOnly('/DriProfile');
 const nextTrack = resolveRaceTrack(getDataDomOnly('/TrackProfile'), (nextRaceInfo() || {}).track);
 const testGapp = lookupGappTrack(testing.trackName, 'trackData');
 const testWearT = lookupGappTrack(testing.trackName, 'wearData');
 if (!car || !driver || !testGapp || !testWearT) { gate(`missing ${!testGapp || !testWearT ? 'GAPP data for ' + (testing.trackName || 'the testing track') : 'car/driver data'}`); return out; }
 const worst = PART_NAMES.map((n, i) => ({ n, w: parseInt(car[PART_WEAR_KEYS[i]]) || 0 })).sort((x, y) => y.w - x.w)[0];
 if (worst.w > 90) { gate(`${worst.n} is at ${worst.w}% - GPRO won't test above 90%`); return out; }
 // The stint: max 50 laps (rules 4.3), what's left of the session, what one tank covers.
 const t = testGapp.values;
 const perLapFuel = t[8] * gappFuelPerKm(t[6], numOrDefault(driver.concentration, 100), numOrDefault(driver.aggressiveness, 50), numOrDefault(driver.experience, 50), numOrDefault(driver.techInsight, 50), parseInt(car.lvlEngine) || 1, parseInt(car.lvlElectronics) || 1) / (t[12] || 1);
 const tankLaps = Math.floor((TANK_MAX - 1) / (perLapFuel * 1.05));
 const fuelFor = (laps) => Math.min(TANK_MAX, Math.ceil(perLapFuel * laps * 1.05) + 1);
 const temp = testing.temp != null ? testing.temp : 20;
 const pub = D.trackPub && D.trackPub[testing.trackName];
 const su = calcCarSetupSmart(temp, temp, temp, false, false, false, (pub && pub.power) || MONTREAL_POWER, testing.trackName, driver, car);
 if (!su || !su.Q1) { gate('no setup for the testing track'); return out; }
 const v = su.Q1;
 const stintFields = (laps) => ({ FWing: v['Front Wing'], RWing: v['Rear Wing'], Engine: v['Engine'], Brakes: v['Brakes'], Gear: v['Gearbox'], Suspension: v['Suspension'], Tyres: TYRE_CODES.Hard, Fuel: fuelFor(laps), slStintLength: laps, slResearchPriority: 0 });
 out.tyre = 'Hard';
 // Tyre cap (Heino 'Testing' Q3 "Max laps": the test compound's life at the testing track and its
 // current temperature, down to the wear limit) - the old stint length looked only at 50 laps and
 // the tank. Same GAPP tyre-life formula the race strategy uses.
 out.tyreMaxLaps = null;
 try {
 const sc = D.gapp.stopCalc;
 const sup = resolveActiveSupplier(getDataDomOnly('/TyreSuppliers'));
 const supFactor = sup && sup.name ? gappLookupByName(sc.tyreSupplierFactor, sup.name) : undefined;
 const pubT = D.trackPub && D.trackPub[testing.trackName];
 const wl = gappLookupByName(sc.trackWearLevelMap, (pubT && pubT.tyreWear) || 'Medium');
 if (supFactor !== undefined) {
 const lifeKm = gappTyreLifeKm({ trackWearLevel: wl !== undefined ? wl : 2, temp: testing.temp != null ? testing.temp : 20, supFactor, typeIdx: 3,
 suspLvl: parseInt(car[PART_LVL_KEYS[PART_NAMES.indexOf('Suspension')]]) || 1, aggr: numOrDefault(driver.aggressiveness, 50), exp: numOrDefault(driver.experience, 50),
 weight: numOrDefault(driver.weight, 75), trackWearFactor: t[9], wetFactor: 1, ctFactor: 1 });
 const wearLimit = tyreWearLimit(false);
 out.tyreMaxLaps = Math.floor(lifeKm * (100 - wearLimit) / 100 / (t[8] / (t[12] || 60)));
 }
 } catch (e) { logDebug('[GPRO][testing] tyre cap: ' + e.message); }
 out.stintLaps = Math.max(5, Math.min(50, lapsLeft, tankLaps, out.tyreMaxLaps || 50));
 out.fuel = fuelFor(out.stintLaps);
 out.fields = stintFields(out.stintLaps);
 // Wear: per part, laps until test wear + the next race's predicted wear reaches the ceiling.
 const raceWear = calcPartsWear(car, driver, 0, nextTrack && nextTrack.trackName) || [];
 const df = calcDriverWearFactor(driver);
 const lf = D.gapp.levelFactors;
 const testLapsTrack = t[12] || 60;
 // Measured test wear / GAPP prediction (testingLedger) once 5+ part readings exist.
 const ledger = testingLedger();
 out.predWearPerLap = [];
 // Seeded measurements (D.testWearSeed) on this testing track at the same part level, compared with
 // the raw GAPP rate below; logged ones (testingLedger) come with their own prediction.
 const seedRatios = [];
 (D.testWearSeed || []).filter((sd) => sd.track === testing.trackName).forEach((sd) => {
 PART_NAMES.forEach((n, i) => {
 if (sd.wear[n] == null || (sd.levels[n] || 0) !== (parseInt(car[PART_LVL_KEYS[i]]) || 1)) return;
 const raw = gappPartRaceWear(testWearT, lf, i, sd.levels[n], 0, df) / testLapsTrack;
 if (raw > 0) seedRatios.push((sd.wear[n] / sd.laps) / raw);
 });
 });
 const allRatios = seedRatios.concat(ledger.testWearRatio != null ? [ledger.testWearRatio] : []);
 const testWearCal = allRatios.length ? medianOf(allRatios) : 1;
 out.testWearCal = allRatios.length ? { ratio: testWearCal, n: seedRatios.length + (ledger.testWearRatio != null ? ledger.wearPerLap.length : 0) } : null;
 let lapBudget = lapsLeft, binding = null;
 out.wearAfter = [];
 PART_NAMES.forEach((n, i) => {
 const perLapRaw = gappPartRaceWear(testWearT, lf, i, parseInt(car[PART_LVL_KEYS[i]]) || 1, 0, df) / testLapsTrack;
 out.predWearPerLap.push(Math.round(perLapRaw * 1000) / 1000);
 const perLap = perLapRaw * testWearCal;
 const now = parseInt(car[PART_WEAR_KEYS[i]]) || 0, race = (raceWear[i] && raceWear[i].raceWear) || 0;
 // A part already projected past the fail line is replaced by the car step, which runs AFTER
 // testing (PILOT_STEPS) - test wear on it costs nothing. Only while GPRO's one car update of the
 // race is still unused; once it is, every part must reach the flag as it is.
 const doomed = !carLocked && now + race >= FAIL_LINE();
 if (doomed) { out.replacedAnyway = (out.replacedAnyway || []).concat([n]); }
 const lapsOk = doomed ? lapsLeft : perLap > 0 ? Math.floor((TEST_WEAR_CEILING - now - race) / perLap) : lapsLeft;
 if (lapsOk < lapBudget) { lapBudget = lapsOk; binding = n; }
 const end = Math.round(now + race + perLap * out.stintLaps);
 if (end > TEST_WEAR_CEILING) out.wearAfter.push(`${n} ~${end}%`);
 });
 if (out.wearAfter.length) out.warnings.push(`a ${out.stintLaps}-lap stint, then ${(nextTrack && nextTrack.trackName) || 'the next race'}, would take ${out.wearAfter.join(', ')} by the flag (${lapBudget > 0 ? `${lapBudget} laps stay under ${TEST_WEAR_CEILING}%` : `even the race alone gets ${binding} close to the limit`})`);
 if (lapBudget < 5) { if (!out.skip) out.skip = `${binding} would end the next race above ${TEST_WEAR_CEILING}% with any testing`; }
 else {
 const autoLaps = Math.max(5, Math.min(50, lapBudget, lapsLeft, tankLaps, out.tyreMaxLaps || 50));
 out.autoFields = stintFields(autoLaps);
 out.autoLaps = autoLaps;
 out.plannedLaps = Math.min(lapBudget, lapsLeft);
 }
 // What the stint costs beyond the $1M session: the part wear it adds, valued at part prices.
 const lvNow = PART_LVL_KEYS.map((k) => parseInt(car[k]) || 1);
 out.stintWearCost = partWearCost(out.predWearPerLap.map((x) => x * testWearCal * out.stintLaps), lvNow);
 out.aim = testingAim(car);
 if (out.aim) {
 out.fields.slResearchPriority = { text: out.aim.priority };
 if (out.autoFields) out.autoFields.slResearchPriority = { text: out.aim.priority };
 }
 out.ledger = ledger;
 out.why = `${out.why} Research priority from gpro-tools.eu's points table; the aim is an own heuristic.`;
 return out;
 }

 function renderTesting(league) {
  const gapp = (typeof GPRO_DATA !== 'undefined') ? GPRO_DATA.gapp : null;
  const testing = parseTestingDOM(document);
  if (!testing || (!testing.trackName && !testing.stintsDone.length)) {
  body(mkRec('No testing data found. Make sure you are on Testing.asp with a test session in progress.', 'warn') +
  `<div style="margin-top:8px;"><button id="gpro-retry" style="background:#374151;color:#d1d5db;border:none;padding:5px 14px;border-radius:6px;cursor:pointer;font-size:12px;">Retry</button></div>`);
  setTimeout(() => { document.getElementById('gpro-retry')?.addEventListener('click', () => location.reload()); }, 100);
  return;
  }
  let h = '';
  const trackName = testing.trackName;
  if (trackName) h += mkRow('Test track', `<strong style="color:${PALETTE.text};">${esc(trackName)}</strong>`);

  const gappTrack = gapp ? lookupGappTrack(trackName, 'trackData') : null;
  if (!gapp) {
  h += mkRec('D.gapp is not loaded — no per-track expectations available. Track-level expectations need D.gapp (loaded via gpro-data.js).', 'warn');
  } else if (!gappTrack) {
  h += mkRec(`No D.gapp trackData entry for "${esc(trackName)}" — expected fuel/tyre figures unavailable for this track.`, 'warn');
  }

  if (gapp && gappTrack) {
  const sc = gapp.stopCalc;
  const t = gappTrack.values;
  const trackDistanceTotal = t[8], trackFuelDry = t[6], trackFuelWet = t[7], trackWearFactor = t[9], trackLaps = t[12];
  const laps = trackLaps || 0;
  const ff = gapp.fuelFactorCoeffs;
  // Neutral driver/car baseline (no DOM guarantees on Testing.asp for skills/levels) so the
  // expected numbers stand on their own; the race stand's own call sites feed real values.
  const fuelFactor = ff.concentration * 100 + ff.aggressiveness * 50 + ff.experience * 50 + ff.techInsight * 50 + ff.engineLevel * 5 + ff.electronicsLevel * 5;
  const fuelPerLapDry = (trackDistanceTotal * (trackFuelDry + fuelFactor) / (laps || 1));
  const fuelPerLapWet = trackFuelWet ? (trackDistanceTotal * (trackFuelWet + fuelFactor) / (laps || 1)) : fuelPerLapDry * wetFuelRatio(null);
  const wearLimit = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.tyreConstants && GPRO_DATA.tyreConstants.wearThreshold) ? GPRO_DATA.tyreConstants.wearThreshold : 15;
  const wearLevel = 2; // 'Medium' default — Testing.asp doesn't expose the track's wear rating
  const rTemp = 25;

  function testStopsFor(tyreTypeIdx, wetFactor) {
  const productFactors = Math.pow(sc.trackWearLevelExp, wearLevel) * Math.pow(sc.tempExp, rTemp) * Math.pow(sc.supplierExp, 0) *
  Math.pow(sc.tyreTypeExp, tyreTypeIdx) * Math.pow(sc.suspensionExp, 5) * Math.pow(sc.aggressivenessExp, 50) *
  Math.pow(sc.experienceExp, 50) * Math.pow(sc.weightExp, 75);
  const stops = Math.ceil(trackDistanceTotal / ((productFactors * sc.baseWear * trackWearFactor * wetFactor) * ((100 - wearLimit) / 100))) - 1;
  return Math.max(0, stops);
  }

  let fuelHtml = `
  <div style="${ST.row}"><span style="${ST.label}">Expected fuel (dry)</span><span style="${ST.value}"><strong>${fuelPerLapDry.toFixed(2)} L/lap</strong></span></div>
  <div style="${ST.row}"><span style="${ST.label}">Expected fuel (wet)</span><span style="${ST.value}"><strong>${fuelPerLapWet.toFixed(2)} L/lap</strong></span></div>
  <div style="${ST.row}"><span style="${ST.label}">Fuel strategy</span><span style="${ST.value}">Tank ${gapp.fuelTimeCalcConstant ? '×' + gapp.fuelTimeCalcConstant : '—'} FLD. Full-tank stint: ${laps ? Math.ceil(fuelPerLapDry * laps * 1.03) + ' L' : '—'}</span></div>`;
  fuelHtml += '<div style="margin-top:6px;border-top:1px solid ' + PALETTE.borderSoft + ';padding-top:6px;">';
  fuelHtml += '<div style="font-size:10px;color:' + PALETTE.textDim + ';font-weight:700;margin-bottom:2px;">Expected stops this track (neutral baseline)</div>';
  fuelHtml += [
  { name: 'Extra Soft', idx: 0, wetFactor: 1 },
  { name: 'Soft', idx: 1, wetFactor: 1 },
  { name: 'Medium', idx: 2, wetFactor: 1 },
  { name: 'Hard', idx: 3, wetFactor: 1 },
  { name: 'Rain', idx: sc.rainTyreTypeIndex, wetFactor: 0.73 },
  ].map(c => `<div style="${ST.row}"><span style="${ST.label}">${esc(c.name)}</span><span style="${ST.value}">${testStopsFor(c.idx, c.wetFactor)} stop(s)</span></div>`).join('');
  fuelHtml += '</div>';
  h += mkSection('Expected fuel & tyre wear (D.gapp)', fuelHtml + `<span style="font-size:9px;color:${PALETTE.textDim};">Neutral driver/car baseline (conc 100/aggr 50/exp 50/TI 50, susp L5, 25°C). The race stand uses your real driver/car/supplier.</span>`);

  if (testing.stintsDone && testing.stintsDone.length) {
  const stintsHtml = testing.stintsDone.map((s, i) => {
  const lapsDone = parseInt((s.lapsDone || '0/0').split('/')[0]) || 0;
  const measured = (s.setFuel > s.fuelLeft && lapsDone > 0) ? (s.setFuel - s.fuelLeft) / lapsDone : null;
  const norm = measured !== null ? ((measured / fuelPerLapDry) * 100) : null;
  const verdict = measured === null ? `<span style="color:${PALETTE.textDim};">—</span>`
  : (Math.abs(norm - 100) <= 10 ? `<span style="color:${VERDICT.good};">✓ ${measured.toFixed(2)} L/lap (matches ${(fuelPerLapDry).toFixed(2)})</span>`
  : `<span style="color:${VERDICT.warn};">Δ ${measured.toFixed(2)} L/lap measured (expected ${fuelPerLapDry.toFixed(2)})</span>`);
  return `<div style="${ST.row}"><span style="${ST.label}">Stint ${i + 1} (${esc(s.lapsDone)} laps)</span><span style="${ST.value}">${esc(s.setFuel)} L set / ${esc(s.fuelLeft)} L left → ${verdict}</span></div>`;
  }).join('');
  h += mkSection('Measured test stints', stintsHtml + `<span style="font-size:9px;color:${PALETTE.textDim};">Parsed from this page. Dry-baseline comparison; wet laps burn less fuel than dry.</span>`);
  }
  }

  // Testing points history - GPRO doesn't publish how test laps become car character points
  // (rules 4.4: it depends on TD/staff/facilities and gets harder the more you have), so every
  // distinct reading is kept for a later fit and exported with the rest of the data.
  if (testing.points && testing.points.test) {
  let hist = [];
  try { hist = JSON.parse(GM_getValue('gpro_test_points_log', '[]')) || []; } catch (e) { hist = []; }
  const snap = JSON.stringify(testing.points) + (testing.session ? testing.session.lapsDone : '');
  if (!hist.length || hist[hist.length - 1].snap !== snap) {
  const entry = { at: Date.now(), snap, points: testing.points, session: testing.session, race: (nextRaceInfo() || {}).key || null, track: testing.trackName || null };
  hist.push(entry);
  // Fresh part wear next to every new testing reading, so consecutive readings give measured wear
  // per test lap (testingLedger). UpdateCar is one extra page fetch, only when the reading changed.
  fetchPageHTML('UpdateCar.asp').then((html) => {
  const d = parseUpdateCarDOM(new DOMParser().parseFromString(html, 'text/html'));
  const wear = d && d.parts ? PART_NAMES.map((n) => { const p = d.parts.find((x) => x.name === n); return p && p.wearFound ? p.currentWear : null; }) : null;
  if (!wear || wear.some((w) => w == null)) return;
  const all = getTestLog();
  const mine = all.find((x) => x.at === entry.at);
  if (mine) { mine.wear = wear; mine.predWearPerLap = (calcTestingPlan(testing, league) || {}).predWearPerLap || null; GM_setValue('gpro_test_points_log', JSON.stringify(all)); }
  }).catch((e) => logError('testing wear read failed:', e.message));
  GM_setValue('gpro_test_points_log', JSON.stringify(hist.slice(-300)));
  }
  }
  const tp = calcTestingPlan(testing, league);
  const f = tp.fields;
  const manual = f ? mkRow('Setup', `FW ${f.FWing} · RW ${f.RWing} · Eng ${f.Engine} · Bra ${f.Brakes} · Gear ${f.Gear} · Susp ${f.Suspension}`) +
  mkRow('Tyres / fuel', `${esc(tp.tyre)} · ${f.Fuel} L`) + mkRow('Stint length', `${f.slStintLength} laps${tp.tyreMaxLaps ? ` <span style="color:${PALETTE.textDim};font-size:9px;">(Hards last ~${tp.tyreMaxLaps} laps here)</span>` : ''}`) + (tp.stintWearCost ? mkRow('Cost of this stint', `~$${(tp.stintWearCost / 1e6).toFixed(2)}M of part wear (part prices x predicted wear) + $1M per session`) : '') + mkRow('Research priority', tp.aim ? `${esc(tp.aim.priority)} <span style="color:${PALETTE.textDim};font-size:9px;">(${esc(tp.aim.why)}; ~${tp.aim.perLap[tp.aim.axis]} test pts/lap there vs 0.27 unfocused)</span>` : 'No special priority') +
  `<button id="gpro-test-fill" style="width:100%;margin-top:6px;background:${PALETTE.accent};color:#fff;border:none;padding:7px;border-radius:6px;cursor:pointer;font-size:12px;font-weight:600;">Fill the testing form with this stint</button>` : '';
  h += mkSection('Testing plan', mkRec(tp.skip ? `<strong>Autopilot: don't test now</strong> — ${esc(tp.skip)}` : `<strong>Autopilot: test</strong> — ${tp.autoLaps}-lap stints, ${tp.plannedLaps} laps this session`, tp.skip ? 'info' : 'good')
  + (f ? `<div style="font-size:11px;font-weight:700;color:${PALETTE.text};margin:8px 0 2px;">If you test manually</div>` + manual : '')
  + (tp.warnings.length ? `<div style="font-size:10px;color:${VERDICT.warn};margin-top:6px;">${tp.warnings.map((w) => '⚠ ' + esc(w)).join('<br>')}</div>` : '')
  // v6.47.7 (user 2026-12-18: "wouldn't it have been better to test with the new driver I get long-term?"):
  // testing banks CAR points (they belong to the car and convert over 3 races whatever driver is in
  // the seat), but test points earned scale with the driver's technical insight/experience and
  // testing trains the driver's own attributes - those gains leave with a short-term driver.
  + (() => {
    const dc = typeof getCachedDriverContract === 'function' ? getCachedDriverContract() : null;
    if (!dc || dc.racesLeft == null || dc.racesLeft > 3) return '';
    const dp = ((typeof getStaleData === 'function' && getStaleData('/DriProfile')) || {}).data || {};
    return mkRec(`Driver ${esc(dc.name || '')} has ${dc.racesLeft} race${dc.racesLeft !== 1 ? 's' : ''} left: the car CCPs from this testing still bank for the car, but the driver's own gains from testing (experience / technical insight) leave with him${dp.techInsight != null ? `, and test points scale with his technical insight (currently ${dp.techInsight})` : ''}.`, 'warn');
  })()
  + `<div style="font-size:9px;color:${PALETTE.textDim};margin-top:4px;">${esc(tp.why)}</div>`
  + (() => {
  // Parts route vs testing route to one more car level (39 CCP = one level, experienced-manager
  // rule; part prices from D.partCosts). The CCP-per-session rate isn't published - it's measured
  // from gpro_test_points_log as sessions and races accumulate.
  const carNow = mergeWithCachedCarData(getDataDomOnly('/UpdateCar')) || {};
  const lv = PART_LVL_KEYS.map((k) => parseInt(carNow[k]) || 1);
  const nextLvl = Math.min(9, Math.floor(lv.reduce((a, b) => a + b, 0) / lv.length) + 1);
  const partsCost = D.partCosts && D.partCosts.TOTAL ? D.partCosts.TOTAL[nextLvl - 1] : null;
  const ccp = testing.points && testing.points.ccp ? testing.points.ccp.p + testing.points.ccp.h + testing.points.ccp.a : null;
  return `<div style="font-size:10px;color:${PALETTE.text};margin-top:6px;">One car level: all 11 parts at L${nextLvl} = ${partsCost ? '$' + partsCost.toLocaleString() : '?'} (and re-bought as they wear out) vs 39 car points from testing at $1M a session. Testing points banked now: ${ccp != null ? ccp : '?'} (${ccp != null ? (ccp / 39).toFixed(2) : '?'} levels).</div>`;
  })());
  // Ledger: what testing has bought so far (own tracking; GPRO publishes no conversion rate).
  {
  const L = tp.ledger || testingLedger();
  const lastBank = L.bank.length ? L.bank[L.bank.length - 1] : null;
  const sgn = (x) => (x >= 0 ? '+' : '') + x;
  const lines = [];
  lines.push(`Tested ${L.laps} lap${L.laps !== 1 ? 's' : ''} over ${L.races} race weekend${L.races !== 1 ? 's' : ''} ($${(L.cost / 1e6).toFixed(0)}M in sessions)`);
  if (lastBank) lines.push(`CCP bank ~${sgn(lastBank.p)}/${sgn(lastBank.h)}/${sgn(lastBank.a)} P/H/A after ${esc(lastBank.track)} (race report car P/H/A minus what the part levels explain)`);
  if (testing.points && testing.points.test) {
  const pp = testing.points;
  const fmt = (x) => x ? `${x.p}/${x.h}/${x.a}` : '-';
  lines.push(`In the pipeline: test ${fmt(pp.test)} → R&D ${fmt(pp.rd)} → engineering ${fmt(pp.eng)} → CCP ${fmt(pp.ccp)} (lands over ~${CCP_LAG_RACES} races)`);
  }
  if (L.pointsPerLap != null) lines.push(`Measured ${L.pointsPerLap.toFixed(2)} test points/lap (gpro-tools table: ~0.8)`);
  lines.push(L.rate ? `Conversion: ~${L.rate.per100.toFixed(1)} CCP per 100 test laps (${L.rate.laps} laps that have landed)` : `Conversion: not measured yet - needs test laps ${CCP_LAG_RACES}+ races old and race reports since`);
  lines.push(tp.testWearCal ? `Test wear runs ${tp.testWearCal.ratio.toFixed(2)}x GAPP's prediction here (${tp.testWearCal.n} measured part readings) - the wear gates above use it` : 'Test wear per lap: measured from the next stints (part wear is read after every testing reading)');
  {
  const sd = (D.testWearSeed || []).slice(-1)[0];
  if (sd) {
  const w = PART_NAMES.map((n) => sd.wear[n] || 0), lv = PART_NAMES.map((n) => sd.levels[n] || 1);
  lines.push(`Last measured: ${sd.laps} laps at ${esc(sd.track)} added ${Object.entries(sd.wear).map(([k, v]) => `${k} +${v}`).join(', ')} % wear - worth ~$${(partWearCost(w, lv) / 1e6).toFixed(1)}M of parts on top of the $1M session`);
  }
  }
  h += mkSection('Testing ledger', `<div style="font-size:10px;color:${PALETTE.text};line-height:1.5;">${lines.map((x) => '• ' + x).join('<br>')}</div>`);
  }
  publishPlan('testing', { form: 'formQual', submit: 'DriveStint', fields: tp.autoFields || {}, skip: tp.skip, meta: { lapsDone: testing.session ? testing.session.lapsDone : null }, summary: tp.skip ? '' : `${tp.autoLaps} laps on ${tp.tyre}, ${tp.autoFields.Fuel}L`, sig: tp.autoFields ? planSig(tp.autoFields) : '' });

  body(h);
  const fillBtn = document.getElementById('gpro-test-fill');
  if (fillBtn && tp.fields) fillBtn.addEventListener('click', () => {
  const r = fillForm({ form: 'formQual', fields: tp.fields }, document);
  fillBtn.textContent = r.error || r.missing.length ? `⚠ ${r.error || 'couldn\'t set ' + r.missing.join(', ')}` : '✓ Filled — check it, then press Drive stint';
  });
  }

 // ============================================================
 // RENDER: TRAINING SESSION (TrainingSession.asp)
 // ============================================================
 // Parses driver skills, contract, training sessions from DOM and shows training advice.
 // Order of driver skills for the training recommendation: league-priority attributes first (in
 // the league's order), then the rest by raw value. A skill value of 0 is REAL (stamina can sit at
 // 0) - only absent attributes are skipped; the old `val > 0` filter silently dropped a 0-stamina
 // driver's #1 training target. Aggressiveness is never auto-recommended (higher = more wear; the
 // league rules want 0-49, even though the older driverOptimalTraining reference lists Ninja -> 100).
 function rankTrainingSkills(skills, skillOrder, leagueAttrPriority, labels) {
 const list = skillOrder.filter((sk) => sk !== 'aggressiveness' && skills && skills[sk] != null)
 .map((sk) => ({ key: sk, label: (labels && labels[sk]) || sk, val: skills[sk] }));
 return list.sort((a, b) => {
 if (leagueAttrPriority) {
 const pa = leagueAttrPriority.indexOf(a.key), pb = leagueAttrPriority.indexOf(b.key);
 if (pa !== -1 || pb !== -1) return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
 }
 return a.val - b.val;
 });
 }

 function renderTraining(league) {
 const data = parseTrainingSessionDOM(document);
 if (!data) {
 body(mkRec('No training data found. Make sure you are on TrainingSession.asp.', 'warn') +
 `<div style="margin-top:8px;"><button id="gpro-retry" style="background:#374151;color:#d1d5db;border:none;padding:5px 14px;border-radius:6px;cursor:pointer;font-size:12px;">Retry</button></div>`);
 setTimeout(() => { document.getElementById('gpro-retry')?.addEventListener('click', () => location.reload()); }, 100);
 return;
 }
 let h = '';

 // Driver/Career/Contract/Skills sections removed 2026-08-13 (explicit user request: "I don't
 // really need to see all this, it should be used internally if required") - same "UI stays
 // copy-paste-simple" precedent as the Driver Offer Advisor trim (CLAUDE.md). The user is
 // physically on TrainingSession.asp already and can see their own driver's name/career/contract/
 // skill bars directly on the page; re-displaying them added nothing. `data.skills`/`data.contract`
 // etc are still fully parsed and drive everything below (session recommendations, optimal-training
 // gaps, track focus, budget check) - only the raw restated cards are gone.
 const skillOrder = ['concentration', 'talent', 'aggressiveness', 'experience', 'techInsight', 'stamina', 'charisma', 'motivation'];
 const skillLabels = { concentration: 'Concentration', talent: 'Talent', aggressiveness: 'Aggressiveness', experience: 'Experience', techInsight: 'Technical Insight', stamina: 'Stamina', charisma: 'Charisma', motivation: 'Motivation' };

 // Session-to-skill mapping - was previously this project's own unsourced guess. Replaced
 // 2026-07-27 with D.trainingSessionEffects (gpro-data.js), sourced from a community reference
 // (gproracers.forumotion.com/t65-driver-stats) with up/down directions instead of a flat list -
 // GPRO's own wiki says the exact effect isn't perfectly deterministic session-to-session, so this
 // is presented as community consensus, not a verified formula, and cited as such below.
 const sessionEffects = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.trainingSessionEffects) || {};

 // Training sessions + recommendations
 // Raw "Available Training" session/cost/effect table removed 2026-08-13 (same request as above -
 // it's the game's own page content restated, not a recommendation). data.sessions still drives
 // the Training Recommendation section below (cheapest session with a confirmed effect per skill).

 // Optimal-training reference (user-provided 2026-08-10): target attribute levels to aim for and
  // the session that raises each one, shown against the driver's current skill values so the gap
  // to each target is visible at a glance. Guidance, not a verified formula.
  // From Amateur up the driver is headed for (or racing in) Pro: entries' proTarget replaces target.
  const proBound = ['Amateur', 'Pro', 'Master', 'Elite'].includes(league);
  const optimalTraining = ((typeof GPRO_DATA !== 'undefined' && GPRO_DATA.driverOptimalTraining) || [])
  .map(ot => (proBound && ot.proTarget != null) ? Object.assign({}, ot, { target: ot.proTarget }) : ot);
  if (optimalTraining.length) {
  let optHtml = '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:10px;">';
  optHtml += '<tr style="color:#60a5fa;font-weight:700;"><td style="padding:3px;">Skill</td><td style="text-align:center;">Now</td><td style="text-align:center;">Target</td><td style="text-align:center;">Gap</td><td style="padding:3px;">Session</td></tr>';
  optimalTraining.forEach(ot => {
  const now = data.skills[ot.skill];
  const gap = now != null ? Math.max(0, ot.target - now) : null;
  const gapStr = gap == null ? '?' : gap === 0 ? '<span style="color:#10b981;">Met</span>' : `+${gap}`;
  optHtml += `<tr><td style="padding:3px;color:#d1d5db;">${ot.label}</td><td style="text-align:center;color:#9ca3af;">${now != null ? now : '?'}</td><td style="text-align:center;color:#f59e0b;font-weight:600;">${ot.target}</td><td style="text-align:center;color:${gap === 0 ? '#10b981' : '#ef4444'};font-weight:600;">${gapStr}</td><td style="padding:3px;color:#6b7280;font-size:9px;">${ot.session}</td></tr>`;
  });
  optHtml += '</table></div>';
  h += mkSection('Driver Optimal Training', optHtml + `<div style="font-size:9px;color:#6b7280;margin-top:4px;">${optimalTraining.map(o => `${o.label} to ${o.target} via ${o.session}`).join(' • ')} - guidance, not a verified formula.</div>`);
  }


 // Training recommendations — map weakest skills to best session, weighted by which attributes
 // actually matter at this driver's league (D.driverAttributeLeaguePriority) instead of pure
 // raw-lowest-value, per the same community guide - e.g. Talent is untrainable and mostly
 // irrelevant to flag for a Rookie driver even if it's numerically their lowest stat.
 const leagueAttrPriority = league && typeof GPRO_DATA !== 'undefined' && GPRO_DATA.driverAttributeLeaguePriority
 && GPRO_DATA.driverAttributeLeaguePriority[league];
 const sorted = rankTrainingSkills(data.skills, skillOrder, leagueAttrPriority, skillLabels);
 if (sorted.length) {
 const weakest = sorted.slice(0, 3);
 let planSession = null;
 let recHtml = '<div style="font-size:10px;color:#d1d5db;">';
 recHtml += `<div style="color:#f59e0b;font-weight:600;margin-bottom:4px;">${leagueAttrPriority ? `Priority skills for ${league} league` : 'Weakest skills (biggest training impact)'}:</div>`;
 weakest.forEach((s, i) => {
 // Find best (cheapest) session that reports increasing this skill
 let bestSession = null;
 let bestCost = Infinity;
 data.sessions.forEach(sess => {
 const eff = sessionEffects[sess.id];
 if (eff && eff.up.includes(s.key) && sess.cost < bestCost) {
 bestSession = sess;
 bestCost = sess.cost;
 }
 });
 if (i === 0) planSession = bestSession;
 const tradeoffSess = bestSession && sessionEffects[bestSession.id];
 const tradeoff = tradeoffSess && tradeoffSess.down.length ? ` (trade-off: ↓ ${tradeoffSess.down.map(a => skillLabels[a] || a).join(', ')})` : '';
 const rec = bestSession ? ` → ${bestSession.label} ($${bestSession.cost.toLocaleString()})${tradeoff}` : ' → no session with a confirmed effect on this skill';
 recHtml += `<div style="padding:2px 0;">${i + 1}. <span style="color:#ef4444;font-weight:600;">${s.label}</span> — ${s.val}${rec}</div>`;
 });
 recHtml += '</div>';
  h += mkSection(leagueAttrPriority ? `Training Recommendation (${league})` : 'Training Recommendation', recHtml);
  // Autopilot / "Fill this page's form": the top recommendation's session.
  const cashNow = (getCachedCarData() || {}).cash || 0;
  // GPRO allows one session per race: after it the page hides the session select, disables Train
  // driver and says so (read live 2026-11-18).
  const trainedThisRace = DRIVER_TRAINED_RE.test(document.body ? document.body.textContent : '');
  publishPlan('driverTrain', { form: 'formTraining', submit: 'TrainDriver', fields: planSession ? { SessionType: planSession.id } : {}, locked: trainedThisRace,
  skip: trainedThisRace ? 'driver already trained for this race' : !planSession ? 'no session with a confirmed effect on the top-priority skill' : cashNow - planSession.cost < PILOT_CASH_RESERVE ? 'cash below the reserve' : null,
  summary: planSession ? `${planSession.label} for ${weakest[0].label} ($${planSession.cost.toLocaleString()})` : '' });
  }

  // Track-Specific Training Advice (using scraped season CTR/PHA data). Prefers currentSeasonCTR
  // (this account's actual current calendar, added 2026-08-13) over the legacy seasonCTR (Season
  // 111 - a different, unmatched track list kept only for historical record - see gpro-data.js).
  // Shows which skills matter most for upcoming tracks based on overtaking difficulty and grip
  const upcomingCTR = (typeof GPRO_DATA !== 'undefined') && (GPRO_DATA.currentSeasonCTR || GPRO_DATA.seasonCTR);
  if (upcomingCTR) {
  const upcomingTracks = upcomingCTR.slice(0, 5); // Next 5 races
  let trackHtml = '<div style="font-size:10px;color:#d1d5db;">';
  trackHtml += '<div style="color:#f59e0b;font-weight:600;margin-bottom:4px;">Upcoming Track Analysis:</div>';
  upcomingTracks.forEach(t => {
   const overtakingBonus = t.overtaking === 'Easy' || t.overtaking === 'Very Easy' ? 'Aggression valuable' : t.overtaking === 'Hard' || t.overtaking === 'Very Hard' ? 'Concentration critical' : 'Balanced approach';
   trackHtml += `<div style="padding:2px 0;font-size:9px;"><span style="color:#60a5fa;font-weight:600;">R${t.race} ${t.track}</span> — ${t.overtaking} overtaking, ${t.grip} grip — ${overtakingBonus}</div>`;
  });
  trackHtml += '</div>';
  h += mkSection('Track-Specific Training Focus', trackHtml + `<span style="font-size:9px;color:#6b7280;">Based on scraped gproanalyzer.info Season 111 CTR data. Easy overtaking = aggression matters more. Hard overtaking = concentration matters more. Grip level affects tyre management skill importance.</span>`);
  }

  // Budget check
 if (data.contract.salary) {
const canAffordSessions = Math.floor(data.contract.salary / 750000);
  h += mkRec(`Salary: $${data.contract.salary.toLocaleString()} — can theoretically fund ~${canAffordSessions} most expensive sessions. Only 1 session per race.`, 'info');
  }

  // Driver OA Calculator (ported from BLACK STAR RACING Heino.xlsx v1.69.11.A "OA" sheet, 2026-09-19):
  // OA = SUM(attr x weight), no constant. Weights live in D.driverOaCalc.weight and were validated
  // against that sheet's own example driver (sum = 119.38971 = sheet's OA exactly). Presents the
  // driver's current OA vs the league cap, which attributes move it most at this league, and a
  // projection to the user's own optimal-training targets (D.driverOptimalTraining). Own heuristic
  // beyond the raw weights - disclosed below, never presented as a confirmed GPRO formula.
  const oaCalcW = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.driverOaCalc && GPRO_DATA.driverOaCalc.weight) || {};
  const oaKeys = Object.keys(oaCalcW);
  if (oaKeys.length) {
  const attrVal = (k) => k === 'weight' ? (numOrDefault(data.weight, 0)) : (data.skills[k] != null ? data.skills[k] : 0);
  let oaSum = 0;
  const term = {};
  oaKeys.forEach(k => { term[k] = attrVal(k) * oaCalcW[k]; oaSum += term[k]; });
  const leagueCfg = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.leagues && GPRO_DATA.leagues[league]) || null;
  const oaCap = leagueCfg && leagueCfg.driverMaxOA || null;
  const gameOa = data.skills.overall;
  // Leverage = |weight| x (league-priority boost), so the top rows match both what matters at this
  // league AND what actually moves OA; weight(kg) has a tiny absolute weight but is cheap to cut.
  const priorityList = league && (typeof GPRO_DATA !== 'undefined') && GPRO_DATA.driverAttributeLeaguePriority && GPRO_DATA.driverAttributeLeaguePriority[league];
  const contrib = oaKeys.map(k => {
  const lev = Math.abs(oaCalcW[k]) * (priorityList && priorityList.includes(k) ? 2 : 1);
  const label = k === 'weight' ? 'Weight' : (skillLabels[k] || k);
  return { key: k, label, val: attrVal(k), w: oaCalcW[k], term: term[k], lev };
  }).sort((a, b) => b.lev - a.lev);
  // Projected OA if the user's optimal-training targets (D.driverOptimalTraining) were all met
  const targetMap = {};
  optimalTraining.forEach(t => { if (t.skill && t.target != null) targetMap[t.skill] = t.target; });
  // Targets are floors: an attribute already above its target stays at its current value in the
  // projection (the old formula replaced 209 Tech Insight with target 125, lowering the projection).
  const oaAtTarget = oaKeys.reduce((s, k) => s + (targetMap[k] != null ? Math.max(attrVal(k), targetMap[k]) : attrVal(k)) * oaCalcW[k], 0);
  const capColor = oaCap != null
  ? (oaSum > oaCap ? VERDICT.bad : oaCap - oaSum <= 5 ? VERDICT.warn : VERDICT.good)
  : VERDICT.info;
  let oaHtml = '<div style="font-size:10px;color:#d1d5db;">';
  oaHtml += `<div style="display:flex;flex-wrap:wrap;gap:10px;align-items:baseline;margin-bottom:4px;">`;
  oaHtml += `<span style="font-size:13px;font-weight:700;color:#f1f5f9;">OA ${oaSum.toFixed(2)}</span>`;
  if (oaCap != null) oaHtml += `<span style="color:${capColor};">${oaSum > oaCap ? 'over' : oaCap - oaSum <= 5 ? 'near' : 'vs'} ${league} cap ${oaCap}${oaSum >= oaCap ? ' — promotion resets this driver' : ''}</span>`;
  if (gameOa != null) oaHtml += `<span style="color:#6b7280;font-size:9px;">(game shows ${gameOa}${Math.abs(gameOa - oaSum) > 1 ? ` — our sum is ${(oaSum - gameOa) >= 0 ? '+' : ''}${(oaSum - gameOa).toFixed(1)} off; check recent attribute changes` : ' — matches'})</span>`;
  oaHtml += '</div>';
  oaHtml += '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:10px;">';
  oaHtml += '<tr style="color:#9ca3af;text-align:left;"><th style="padding:2px 6px;">Attribute</th><th style="padding:2px 6px;text-align:center;">Val</th><th style="padding:2px 6px;text-align:center;">Wt</th><th style="padding:2px 6px;text-align:right;">OA</th></tr>';
  contrib.forEach(c => {
  oaHtml += `<tr><td style="padding:2px 6px;color:#d1d5db;">${c.label}${priorityList && priorityList.includes(c.key) ? '<span style="color:#f59e0b;"> ★</span>' : ''}</td><td style="padding:2px 6px;text-align:center;color:#9ca3af;">${c.val}</td><td style="padding:2px 6px;text-align:center;color:#6b7280;">${c.w}</td><td style="padding:2px 6px;text-align:right;color:#9ca3af;">${c.term.toFixed(2)}</td></tr>`;
  });
  oaHtml += `</table></div>`;
  if (Object.keys(targetMap).length) {
  const gain = oaAtTarget - oaSum;
  oaHtml += `<div style="font-size:9px;color:#6b7280;margin-top:4px;">At your optimal-training targets: <span style="color:#10b981;font-weight:600;">OA ${oaAtTarget.toFixed(2)}</span> ${gain > 0 ? `(+${gain.toFixed(2)})` : gain < 0 ? `(${gain.toFixed(2)})` : ''}.</div>`;
  }
  oaHtml += `<div style="font-size:9px;color:#6b7280;margin-top:2px;">OA = Σ(attr × weight) using Heino's fitted weights — matches the game's OA in testing; presented as guidance, not a confirmed GPRO formula. ★ = league-priority attribute.</div>`;
  oaHtml += '</div>';
  h += mkSection('Driver OA Calculator', oaHtml);
  }

 h += `<div style="font-size:9px;color:#6b7280;margin-top:4px;">Training advice is community consensus (see sources above), weighted by your league's priority attributes when your league is detected${league ? ` (currently ${league})` : ''} - not a verified GPRO formula. Each training session may not affect skills identically every time.</div>`;

 body(h);
 }

 // ============================================================
 // RENDER: DRIVER / TD MARKET PAGE (AvailDrivers.asp / AvailTechDirectors.asp)
 // ============================================================
 // Shown when the user physically visits a market page — same data as the menu command
 // but using DOM-parsed data when available, falling back to API.
 // League the manager signs in now (for the OA cap) - set by renderMarketPage; the driver TARGETS can
 // be another league via the "Choosing a driver for" dropdown (user, 2026-11-14: promotion is coming
 // and the next driver should fit Amateur).
 let marketSigningLeague = null;
 const MARKET_TARGET_LEAGUE_KEY = 'gpro_market_target_league';
 async function renderMarketPage(type) {
 createPanel(type === 'drivers' ? 'Driver Market Advisor' : 'TD Market Advisor');
 body(`<div style="${ST.loading}">Loading market data...</div>`);
 try {
 // Real bug fixed 2026-08-12 (explicit user request: "I thought we said it'd be better and more
 // efficient for me to choose the filters first and then run the search?"): this used to
 // unconditionally crawl the ENTIRE market (every page) before the user had a chance to set any
 // filter, which defeated the whole point of filtering first. Initial render now uses only page 1
 // (the live DOM) plus whatever's in the stale cache from a previous visit - the full crawl only
 // happens once the user clicks Apply Filters / Scan (see ensureFullMarketFetched), and even then
 // it's bounded by the current OA filter: GPRO returns rows OA-descending, so once a page's OA
 // drops below the filter's minimum, every further page can only be lower still - no point
 // fetching them.
  const idKey = type === 'drivers' ? 'driId' : 'tdId';
  const domRows = parseAvailListDOM(document, idKey);
  const marketEndpoint = type === 'drivers' ? '/AvailDrivers' : '/AvailTDs';
  const marketKey = type === 'drivers' ? 'drivers' : 'tds';
  const prevMarket = getStaleData(marketEndpoint);
  const prevRows = (prevMarket && prevMarket.data && prevMarket.data[marketKey]) || [];
  const allRows = domRows ? mergeMarketRows(prevRows, domRows, idKey) : prevRows;
  if (domRows) setStaleData(marketEndpoint, { [marketKey]: allRows });
  const leagueInfo = await detectLeagueFresh();
  let h = '';
  let league = leagueInfo.league || (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.currentLeague) || 'Amateur';
 // Live market rows prove the signing league even when the page shows no group link (see
 // leagueFromMarketRows) - use them before any cached league value shapes the OA band.
 if (type === 'drivers' && domRows && domRows.length) {
 const inferred = leagueFromMarketRows(domRows);
 if (inferred) { league = inferred; leagueInfo.league = inferred; leagueInfo.source = 'market page OA ceiling'; }
 }
 const emptyReason = 'Could not read the market table on this page - if this just loaded, wait a moment and click Retry.';
 const cachedCarForMarket = getCachedCarData();
 const marketCash = cachedCarForMarket && cachedCarForMarket.cash > 0 ? cachedCarForMarket.cash : null;
 // Hoisted out of the if/else below so the post-body() wiring section can reference whichever
 // one applies without a ReferenceError (const inside each branch would go out of scope).
 let sel = null, tdSel = null, targetLeague = null;

  if (type === 'drivers') {
  // allRows = page 1 (live) + whatever's cached from a previous visit - a partial view, not the
  // whole market. The full crawl only runs once Apply Filters / Scan is clicked (see
  // ensureFullMarketFetched), so this initial count is honestly labeled as partial below.
  const drivers = allRows;
  h += mkDecisionBoard([{ id: 'gpro-sec-market-drivers', label: 'Drivers', verdict: `${drivers.length} cached so far`, tone: drivers.length ? 'info' : 'warn' }]);
  h += leagueSourceLine(leagueInfo);
  marketSigningLeague = league;
  const targetLeagues = Object.keys(D.driverSelection || {});
  const savedTarget = GM_getValue(MARKET_TARGET_LEAGUE_KEY, '');
  targetLeague = targetLeagues.includes(savedTarget) ? savedTarget : league;
  h += `<div style="display:flex;align-items:center;gap:8px;margin:6px 0;font-size:11px;color:#d1d5db;">Choosing a driver for <select id="gpro-target-league" style="background:#111827;color:#e5e7eb;border:1px solid #374151;border-radius:6px;padding:3px 6px;">` +
  targetLeagues.map((l) => `<option value="${esc(l)}"${l === targetLeague ? ' selected' : ''}>${esc(l)}${l === league ? ' (current)' : ''}</option>`).join('') + `</select></div>`;
  if (targetLeague !== league) h += `<div style="font-size:9px;color:#f59e0b;margin-bottom:4px;">Targets, filters and scoring follow ${esc(targetLeague)}. GPRO only lets you sign drivers up to your current league's OA cap (${esc(league)}: ${((D.leagues || {})[league] || {}).driverMaxOA || '?'}), so a higher-OA ${esc(targetLeague)} driver can be signed once you are in ${esc(targetLeague)}.</div>`;
  sel = D.driverSelection && D.driverSelection[targetLeague];
  h += currentDriverVsTargetsHtml(sel, targetLeague);
 if (sel) h += driverOutcomeHtml(Object.entries(sel.attributes), targetLeague);
  h += mkSection(`Available Drivers (${drivers.length} cached - set filters below, then Apply/Scan to search the whole market)`,
  drivers.length ? mkShortlistSection(drivers, 'driId', sel && sel.targetOA, marketCash, targetLeague, 'driver', 'drivers', sel && Object.entries(sel.attributes)) : mkRec(emptyReason, 'warn'),
  'gpro-sec-market-drivers');

 // Driver selection criteria
 if (sel) {
 let selHtml = `<div style="font-size:9px;color:#9ca3af;margin-bottom:4px;">Target OA: ${sel.targetOA.min}-${sel.targetOA.max}</div>`;
 Object.entries(sel.attributes).sort((a, b) => a[1].priority - b[1].priority).forEach(([attr, info]) => {
 selHtml += mkRow(`${info.priority}. ${attr}`, `${info.target}`);
 selHtml += `<div style="font-size:9px;color:#6b7280;padding-left:8px;margin-bottom:2px;">${info.note}</div>`;
 });
 selHtml += `<div style="font-size:9px;color:#9ca3af;margin-top:4px;">${sel.budget}</div>`;
 h += `<details style="margin-top:8px;"><summary style="cursor:pointer;color:#60a5fa;font-size:11px;font-weight:700;padding:4px 0;">What to look for (${targetLeague || league} league)</summary>${selHtml}</details>`;
 } else if (league) {
 // D.driverSelection only has calibrated targets for Rookie/Amateur so far - rather than
 // silently omitting the section for Pro/Master/Elite (which reads as "nothing to shortlist"),
 // say plainly that the guidance doesn't exist yet for this league.
 h += `<div style="font-size:9px;color:#f59e0b;margin-top:8px;">No target-attribute guidance calibrated yet for ${league} league (only Rookie/Amateur so far) - the driver list above is still real, just without a "what to look for" checklist.</div>`;
 }
   } else {
  const tds = allRows;
  h += mkDecisionBoard([{ id: 'gpro-sec-market-tds', label: 'TDs', verdict: `${tds.length} cached so far`, tone: tds.length ? 'info' : 'warn' }]);
  h += leagueSourceLine(leagueInfo);
  tdSel = D.tdSelection && D.tdSelection[league];
  h += mkSection(`Available Technical Directors (${tds.length} cached - set filters below, then Apply/Scan to search the whole market)`,
  tds.length ? mkShortlistSection(tds, 'tdId', tdSel && tdSel.targetOA, marketCash, league, 'TD', 'tds', tdSel && Object.entries(tdSel.skills)) : mkRec(emptyReason, 'warn'),
  'gpro-sec-market-tds');
 if (tdSel) {
 let tdSelHtml = `<div style="font-size:9px;color:#9ca3af;margin-bottom:4px;">Target OA: ${tdSel.targetOA.min}-${tdSel.targetOA.max}</div><div style="font-size:9px;color:#f59e0b;margin-bottom:4px;">⚠️ TD OA caps are wiki-sourced and NOT independently confirmed - this project's driver OA caps came from the same wiki and turned out to be wrong (corrected 2026-07-27 via live in-game confirmation). Verify against what the game actually lets you sign before relying on this.</div>`;
 Object.entries(tdSel.skills).sort((a, b) => a[1].priority - b[1].priority).forEach(([skill, info]) => {
 tdSelHtml += mkRow(`${info.priority}. ${skill}`, '');
 tdSelHtml += `<div style="font-size:9px;color:#6b7280;padding-left:8px;margin-bottom:2px;">${info.note}</div>`;
 });
 tdSelHtml += `<div style="font-size:9px;color:#9ca3af;margin-top:4px;">${tdSel.budget}</div>`;
 h += `<details style="margin-top:8px;"><summary style="cursor:pointer;color:#60a5fa;font-size:11px;font-weight:700;padding:4px 0;">What to look for in a TD (${league} league)</summary>${tdSelHtml}</details>`;
 } else if (league === 'Rookie' || league === 'Amateur') {
 h += `<div style="font-size:9px;color:#6b7280;margin-top:8px;">TDs aren't available until Pro league.</div>`;
 }
 }

 h += `<div style="font-size:9px;color:#6b7280;margin-top:4px;">Value = OA per $1M salary. 🕐 = retiring soon. Skill/range filters are GPRO Supporters-only via the API.</div>`;
 body(h);
 wireDecisionBoard();
 // autoStart reverted 2026-08-12 (explicit user request): "it shouldn't automatically start the
 // search. I should click on apply filters and THEN it starts... because I'll put in OA, salary
 // etc. which means [fewer] drivers... [need] to scan." Nothing fetches beyond page 1 + cache
 // until Apply Filters / Scan is clicked - see ensureFullMarketFetched, called from inside
 // applyFilterBar/runScanAndFilter using type='drivers'/'tds' (sectionId already equals type).
 if (type === 'drivers' && sel) {
 wireScanFullStatsButton('drivers', 'driId', allRows, Object.entries(sel.attributes), targetLeague || league, false, domRows);
 document.getElementById('gpro-target-league')?.addEventListener('change', (e) => { GM_setValue(MARKET_TARGET_LEAGUE_KEY, e.target.value); location.reload(); });
 } else if (type === 'tds' && tdSel) {
 wireScanFullStatsButton('tds', 'tdId', allRows, Object.entries(tdSel.skills), league, false, domRows);
 }
 } catch (err) {
 body(mkRec(`<strong>Error:</strong> ${err.message}`, 'bad'));
 }
 }

 // ============================================================
 // CACHED CAR DATA (from UpdateCar DOM for use on Q1/Race pages)
 // ============================================================
 function getCachedCarData() {
 try {
 const raw = GM_getValue('gpro_cached_car', null);
 return raw ? JSON.parse(raw) : null;
 } catch (e) { return null; }
 }

 // Parses the account balance directly off gpro.asp's own manager-info table - confirmed markup:
 // <tr><td>Money:</td><td><a href="EconomyHistory.asp">$7.382.670</a></td></tr>. Added 2026-07-31:
 // gpro.asp is visited far more often than UpdateCar.asp (every race check vs only when actively
 // managing the car), so refreshing cash here keeps getCachedCarData().cash correct even on race
 // weekends where the user never opens the Car Advisor at all.
 function parseHomeMoneyDOM(root) {
 root = root || document;
 try {
 const tds = root.querySelectorAll('td');
 for (const td of tds) {
 if (td.textContent.trim() === 'Money:') {
 const valTd = td.nextElementSibling;
 if (!valTd) return null;
 const v = parseGproCash(valTd.textContent);
 return v > 0 ? v : null;
 }
 }
 return null;
 } catch (e) { return null; }
 }

 // Driver contract captured from gpro.asp's own office block (<text>: "Driver: NAME  Races left: N").
 // v6.46.4 (user 2026-12-05: "so I should extend Dave's contract?" — the answer was NO because GPRO
 // blocks extensions when the driver's OA is above the group cap AND a contract that ends at the
 // season reset cannot be renewed even after promotion, per the official wiki FAQ). The dashboard
 // now warns while there is still time to plan.
 const DRIVER_CONTRACT_KEY = 'gpro_driver_contract';
 function parseHomeDriverContract(root) {
 try {
 const text = ((root || document).body || (root || document)).innerText || '';
 const m = text.match(/Driver:\s*([^\n]+?)\s+Races left:\s*(\d+)/i);
 if (!m) return null;
 const sal = text.match(/Salary:\s*(\$[\d.,]+)/i);
 return { name: m[1].trim(), racesLeft: parseInt(m[2], 10), salary: sal ? parseGproCash(sal[1]) : null, capturedAt: Date.now() };
 } catch (e) { return null; }
 }
 function getCachedDriverContract() {
 try { const raw = GM_getValue(DRIVER_CONTRACT_KEY, null); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
 }
 function updateCachedDriverContract(c) {
 if (!c || c.racesLeft == null) return;
 try { GM_setValue(DRIVER_CONTRACT_KEY, JSON.stringify(c)); } catch (e) {}
 }
 // Banner shown on the home dashboard near a contract's end. Uses the cached driver OA (own profile)
 // against the CURRENT group's cap: if the OA is over the cap the game will refuse an extension
 // (Driver Contract page's button is disabled), and a contract that runs out at the season reset
 // leaves the team on the spot - promotion does NOT unlock a renewal afterwards (wiki FAQ).
 function driverContractWarningHtml() {
 const c = getCachedDriverContract();
 if (!c || c.racesLeft == null || c.racesLeft > 3) return '';
 const domGroup = parseLeagueGroupFromDom();
 const league = domGroup ? String(domGroup).split(' - ')[0].trim() : null;
 const cap = (league && typeof GPRO_DATA !== 'undefined' && GPRO_DATA.leagues && GPRO_DATA.leagues[league]) ? GPRO_DATA.leagues[league].driverMaxOA : null;
 const prof = getStaleData('/DriProfile');
 const oa = prof && prof.data && typeof prof.data.overall === 'number' ? prof.data.overall : null;
 const name = esc(c.name || 'Your driver');
 if (oa != null && cap != null && oa > cap) {
 return '<div style="background:#3b0d0d;border:1px solid #ef4444;color:#fecaca;font-size:10px;padding:6px 8px;border-radius:6px;margin-bottom:6px;">' +
 '⚠️ ' + name + '\'s contract ends in ' + c.racesLeft + ' race' + (c.racesLeft !== 1 ? 's' : '') + ' and he CANNOT be extended: his OA ' + oa + ' is above the ' + esc(league || 'group') + ' cap (' + cap + '), so the Contract page\'s extend button is disabled. A contract that expires at the season reset leaves your team on the spot — promotion does not unlock a renewal afterwards (GPRO wiki FAQ). Line up a replacement in your next group (Amateur cap 110) and have him signed before the first race.</div>';
 }
 return '<div style="background:#2d2106;border:1px solid #f59e0b;color:#fde68a;font-size:10px;padding:6px 8px;border-radius:6px;margin-bottom:6px;">📄 ' + name + '\'s contract ends in ' + c.racesLeft + ' race' + (c.racesLeft !== 1 ? 's' : '') + (oa != null && cap != null ? ' (OA ' + oa + (oa <= cap ? ' ≤ ' : ' > ') + 'group cap ' + cap + ')' : '') + '. Extend it from the Driver Contract page while you can — an expired contract is gone, and a driver whose OA is above your next group\'s cap would leave anyway.</div>';
 }

 // Writes a freshly-read cash figure into the same cache slot renderUpdateCar maintains, so every
 // consumer of getCachedCarData().cash (Car Advisor, Market shortlist affordability, etc.) sees it
 // regardless of which page last refreshed it.
 function updateCachedCash(cash) {
 if (!(cash > 0)) return;
 try {
 const cached = getCachedCarData() || {};
 cached.cash = cash;
 GM_setValue('gpro_cached_car', JSON.stringify(cached));
 } catch (e) {}
 }

 // Resolves which tyre supplier is actually signed: Suppliers.asp's capture marks the active one
 // by name (`activeSupplierName`).
 function resolveActiveSupplier(supplierData) {
 if (!supplierData || !supplierData.suppliers) return null;
 if (supplierData.activeSupplierName) {
 return supplierData.suppliers.find(s => s.name === supplierData.activeSupplierName) || null;
 }
 return null;
 }

 function mergeWithCachedCarData(apiCar) {
 const cached = getCachedCarData();
 if (!cached) return apiCar;
 const merged = apiCar || {};
 // If API has 0 for levels/wear, use cached data
 PART_LVL_KEYS.forEach((k, i) => {
 const apiVal = parseInt(merged[k]) || 0;
 const cachedVal = parseInt(cached[k]) || 0;
 merged[k] = apiVal > 0 ? apiVal : cachedVal;
 });
 PART_WEAR_KEYS.forEach((k, i) => {
 const apiVal = parseInt(merged[k]) || 0;
 const cachedVal = parseInt(cached[k]) || 0;
 merged[k] = apiVal > 0 ? apiVal : cachedVal;
 });
 if (!merged.carPower && cached.carPower) merged.carPower = cached.carPower;
 if (!merged.carHandl && cached.carHandl) merged.carHandl = cached.carHandl;
 if (!merged.carAccel && cached.carAccel) merged.carAccel = cached.carAccel;
 return merged;
 }

  // ============================================================
  // RENDER: DRIVER OFFER (DriverProfile.asp "Place your offer" form)
  // ============================================================
  // Advises on the contract-offer form a free-agent driver shows you. All numbers are read live
  // off the page (driver's ask, your cash, current form values) so the advice reflects the real
  // caps the game's own SubmitForm validation enforces - nothing guessed.
  // v6.47.8 (user 2026-12-21): bid scaling for a contested driver. With 2 rivals already bidding,
  // matching the ask exactly ($1,110,000 on a $1,109,907 ask) is only a tie - the rivals can bid the
  // ask too, so the balanced bid now BEATS the ask: +5% per existing offer (2 offers -> 1.10x),
  // capped at 1.5x, rounded UP to the next $5k so it never lands back under the target. Value stays
  // a deliberate under-bid (warned), aggressive 2x; a lone bidder keeps the user's $600K rule.
  function recommendOfferSalary(ask, offersCount, bidStrat) {
  ask = Number(ask) || 0;
  offersCount = Number(offersCount) || 0;
  const contested = offersCount > 0;
  const SOLE_BIDDER_SALARY = 600000;
  const soleBidder = !contested && bidStrat !== 'aggressive';
  let salary;
  if (soleBidder) {
  salary = Math.min(ask || SOLE_BIDDER_SALARY, SOLE_BIDDER_SALARY);
  } else if (bidStrat === 'value') {
  salary = ask * 0.5;
  } else if (bidStrat === 'aggressive') {
  salary = ask * 2;
  } else {
  salary = ask * Math.min(1.5, 1 + 0.05 * offersCount);
  }
  const rounder = (contested && bidStrat !== 'value') ? Math.ceil : Math.round;
  salary = Math.max(Math.round(ask * 0.5 / 5000) * 5000, rounder(salary / 5000) * 5000);
  return { salary, mult: ask > 0 ? salary / ask : 1, soleBidder, contested, belowAsk: contested && salary < ask };
  }
  // v6.47.8: the user's current driver in the SAME Now/Ceiling/Cost terms as market candidates, from
  // the cached own profile (/DriProfile) + the contract salary parsed off gpro.asp.
  function currentDriverScores(priorityEntries, league) {
  const snap = typeof getStaleData === 'function' ? getStaleData('/DriProfile') : null;
  const d = snap && snap.data ? snap.data : null;
  if (!d || !priorityEntries || !priorityEntries.length || typeof recruitmentScores !== 'function') return null;
  const dc = typeof getCachedDriverContract === 'function' ? getCachedDriverContract() : null;
  const salary = dc && dc.salary ? String(dc.salary) : '';
  const sc = recruitmentScores({ age: d.age, salary, fullStats: { concentration: d.concentration, talent: d.talent, aggressiveness: d.aggressiveness, experience: d.experience, techInsight: d.techInsight, stamina: d.stamina, charisma: d.charisma, motivation: d.motivation, weight: d.weight } }, priorityEntries, league, 'driId');
  if (!sc) return null;
  return { name: d.driverName || 'Current driver', oa: d.overall != null ? d.overall : null, age: d.age, salary: dc && dc.salary ? dc.salary : null, racesLeft: dc && dc.racesLeft != null ? dc.racesLeft : null, now: sc.now, ceiling: sc.ceiling, cost: sc.cost, fit: sc.fit };
  }
  // Compare a candidate's scores against the current driver's. Thresholds are our own heuristic:
  // +/-5 Fit is a clear move, +/-2 a slight one, inside that "about equal". The notes explain the
  // dimensions (faster now / higher ceiling / cheaper) so a lateral Fit can still be read correctly.
  function compareCandidateToCurrent(cand, cur) {
  if (!cand || !cur) return null;
  const dFit = cand.fit - cur.fit, dNow = cand.now - cur.now, dCeil = cand.ceiling - cur.ceiling, dCost = cand.cost - cur.cost;
  let verdict, tone;
  if (dFit >= 5) { verdict = 'CLEAR UPGRADE'; tone = 'good'; }
  else if (dFit >= 2) { verdict = 'slight upgrade'; tone = 'good'; }
  else if (dFit <= -5) { verdict = 'DOWNGRADE — keep your current driver'; tone = 'bad'; }
  else if (dFit <= -2) { verdict = 'slight downgrade'; tone = 'warn'; }
  else { verdict = 'about equal — not worth the switch'; tone = 'warn'; }
  const notes = [];
  if (dNow >= 3) notes.push('faster now'); else if (dNow <= -3) notes.push('slower now');
  if (dCeil >= 5) notes.push('higher ceiling'); else if (dCeil <= -5) notes.push('lower ceiling');
  if (dCost >= 10) notes.push('cheaper'); else if (dCost <= -10) notes.push('dearer');
  return { dFit, dNow, dCeil, dCost, verdict, tone, notes };
  }

  function renderDriverOffer() {
  createPanel('Driver Offer Advisor');
  body(`<div style="${ST.loading}">Reading offer form...</div>`);
  try {
  const offer = parseDriverOfferDOM(document);
  if (!offer) {
  body(mkRec('No contract-offer form found on this page - either this driver is already under your contract or the page just loaded. Click Retry or reload.', 'warn') +
  `<div style="margin-top:8px;"><button id="gpro-retry" style="background:#374151;color:#d1d5db;border:none;padding:5px 14px;border-radius:6px;cursor:pointer;font-size:12px;">Retry</button></div>`);
  setTimeout(() => { document.getElementById('gpro-retry')?.addEventListener('click', () => location.reload()); }, 100);
  return;
  }
  let h = '';
  const ask = offer.ask || 0;
  const cash = offer.cash || 0;

  // Game caps from the page's own validation JS:
  //   max bonus per win/podium/point = floor(managersCash / 17)
  //   max championship bonus        = floor(managersCash / 2)  (Elite-only field)
  //   salary outside 0.3x..5x of the ask triggers a "please confirm"
  //   signing fee < 0.3x salary warns; signing fee must be < 3.0x salary (tooltip)

  // Driver/ask/competition/offer-cost detail cards removed from the visible panel per explicit
  // user request 2026-07-31 ("pointless waste... I only need the recommended offers part") -
  // same "UI stays copy-paste-simple" precedent as the other advisors (see CLAUDE.md). All of
  // this is still parsed and used internally below to compute the recommendation - only the
  // separate display cards for it are gone, not the data itself.

  // ---- Recommended offer ----
  // HONESTY NOTE: GPRO's driver-choice model is closed, and rival bid amounts aren't visible, so
  // there is NO proven "win" number and no tool can give you one. This is a transparent heuristic
  // anchored on the driver's asking salary, and it's tunable - you decide how competitive you want
  // to be (a "value" bid vs. a "must-win" bid). All values are held inside the game's own
  // validation caps (read off this page), and the default is a fair, budget-friendly deal - not an
  // attempt to brute-force someone else's bid, which nobody can see anyway.
  const offersCount = offer.totalOffers || 0;
  const contested = offersCount > 0;
  // Bid strategy from Settings (gpro_bid_strategy): value / balanced / aggressive.
  // COMPETITION-AWARE (v6.47.5, user 2026-12-14: the advisor bid 0.8x the ask on a driver with 8
  // offers already - that loses, and GPRO charges the $500K offer cost either way): a lone bidder
  // gets the user's $600K rule (2026-11-05); with rivals the balanced bid is AT the ask (1.0x) and
  // rises 5% per offer above two, capped at 1.4x ask. Value stays a deliberate under-bid (warned),
  // aggressive stays 2x.
  let bidStrat = 'balanced';
  try { bidStrat = GM_getValue('gpro_bid_strategy', 'balanced') || 'balanced'; } catch (e) { bidStrat = 'balanced'; }
  const offerRec = recommendOfferSalary(ask, offersCount, bidStrat);
  const soleBidder = offerRec.soleBidder;
  let recSalary = offerRec.salary;
  // Don't blow your whole cash on one season-long salary; sanity-cap at ~70% of held cash.
  const seasonCap = Math.floor(cash * 0.7);
  recSalary = Math.min(recSalary, seasonCap);
  // Signing fee: generous but capped well inside the <3x rule - 1x salary is a genuinely strong
  // but sane offer that won't overpay on an untested salary.
  const recSignFee = Math.min(Math.round((recSalary * 1.0) / 5000) * 5000, recSalary * 3);
  // Bonuses: keep them modest (result-only upside), never near the legal max - that's the "proven
  // top-tools overpay" trap with zero upside unless the driver actually delivers.
  // User's own experience (2026-11-05): "offer bonuses just do $5 per bonus" - a token amount
  // that still counts as offering bonuses.
  const BONUS_TOKEN = 5;
  const recWinBonus = BONUS_TOKEN;
  const recPodiumBonus = BONUS_TOKEN;
  const recPointBonus = BONUS_TOKEN;
  const recRaces = 17;

  // Budget check: total season commitment = salary*races + fee + offer cost.
  const total = recSalary * recRaces + recSignFee + offer.offerCost;
  const affordable = total <= cash;
  const bufNote = affordable ? '' : mkRec('This recommended offer exceeds the cash you hold — trim salary/races below to stay solvent.', 'bad');

  const belowAsk = contested && recSalary < ask;
  const contestNote = contested
  ? (belowAsk
    ? mkRec(`⚠️ ${offersCount} offer${offersCount !== 1 ? 's are' : ' is'} already on this driver and this bid is BELOW his ask — it will most likely lose, and the offer cost is charged when you make it. Raise the bid to at least the ask or pick a driver with fewer rivals.`, 'warn')
    : mkRec(`ℹ️ ${offersCount} offer${offersCount !== 1 ? 's are' : ' is'} already on this driver. Balanced bids 5% over his ask per rival offer (this bid: ${(recSalary / (ask || 1)).toFixed(2)}x ask) — matching the ask exactly is only a tie among rivals.`, 'info'))
  : '';
  h += mkSection('Recommended offer' + (contested ? ` (contested: ${offersCount} offer${offersCount !== 1 ? 's' : ''})` : ''),
  mkRow('Salary per race', '$' + recSalary.toLocaleString() + `<span style="color:#9ca3af;font-size:9px;"> (~${Math.round(recSalary / Math.max(1, ask) * 10) / 10}x the $${ask.toLocaleString()} ask${soleBidder ? ' - you are the only bidder' : ''})</span>`) +
  (soleBidder && ask && recSalary < ask * 0.3 ? `<div style="font-size:9px;color:#9ca3af;">GPRO will ask you to confirm a salary under 0.3x the ask - that's expected.</div>` : '') +
  mkRow('Signing on fee', '$' + recSignFee.toLocaleString() + `<span style="color:#9ca3af;font-size:9px;"> (${recSignFee === 0 ? 'must be > 0' : Math.round(recSignFee / recSalary * 10) / 10 + 'x salary — keep < 3x'})</span>`) +
  mkRow('Bonus per win', '$' + recWinBonus.toLocaleString() + '<span style="color:#6b7280;font-size:9px;"> result-only</span>') +
  mkRow('Bonus per podium', '$' + recPodiumBonus.toLocaleString() + '<span style="color:#6b7280;font-size:9px;"> result-only</span>') +
  mkRow('Points bonus', '$' + recPointBonus.toLocaleString() + '<span style="color:#6b7280;font-size:9px;"> result-only</span>') +
  mkRow('Championship bonus', offer.champDisabled ? '0 (not offered below Elite)' : '$0') +
  mkRow('Contract length', recRaces + ' races (max - locks the driver in)') +
  mkRow('Visibility', offer.visibility || 'Public offer') +
  mkRow('Est. total commitment', '$' + total.toLocaleString() + (affordable ? '' : ' ❌ exceeds cash')) +
  contestNote +
  bufNote +
  `<div style="font-size:9px;color:#f59e0b;margin-top:2px;">⚠ Heuristic, not proven: no tool can see rivals' bids, so there's no verified "win" bid. Contested drivers are bid at the ask or above (balanced) because an under-ask bid loses without refunding the offer cost; a lone bidder can bid far below. To change your aggressiveness, use the Settings menu.</div>` +
  // GPRO wiki (Staff_Markets, confirmed 2026-07-31): "Maximum of 4 total offers per market
  // (drivers and TDs combined)" - a real constraint worth surfacing here since it bears
  // directly on whether this specific offer is worth spending a slot on, not just its price.
  `<div style="font-size:9px;color:#6b7280;margin-top:2px;">You can have at most 4 open offers total (drivers + TDs combined) per market - spend slots on drivers you'd actually sign.</div>`);

  // v6.47.8: is this driver actually an upgrade on the one you already have?
  try {
  const candProf = parseDriverProfileDOM(document);
  const gDom = parseLeagueGroupFromDom();
  const gStale = getStaleData('/Menu');
  const lg = (gDom ? String(gDom) : (gStale && gStale.data && gStale.data.group) || '').split(' - ')[0].trim() || (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.currentLeague) || 'Amateur';
  const selLg = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.driverSelection && GPRO_DATA.driverSelection[lg]) || null;
  if (candProf && selLg) {
  const pe = Object.entries(selLg.attributes);
  const cur = currentDriverScores(pe, lg);
  const cand = recruitmentScores({ age: candProf.age, salary: String(ask), fullStats: { concentration: candProf.concentration, talent: candProf.talent, aggressiveness: candProf.aggressiveness, experience: candProf.experience, techInsight: candProf.techInsight, stamina: candProf.stamina, charisma: candProf.charisma, motivation: candProf.motivation, weight: candProf.weight } }, pe, lg, 'driId');
  const cmp = compareCandidateToCurrent(cand, cur);
  if (cmp) {
  const col = cmp.tone === 'good' ? VERDICT.good : cmp.tone === 'bad' ? VERDICT.bad : VERDICT.warn;
  const sg = (x) => (x >= 0 ? '+' : '') + x;
  const candName = candProf.driverName || 'This driver';
  let v = mkRow('Your current driver', `${esc(cur.name)}${cur.oa != null ? ' (OA ' + cur.oa + ')' : ''}, age ${cur.age ?? '?'}${cur.salary ? ', $' + cur.salary.toLocaleString() : ''}${cur.racesLeft != null ? ', ' + cur.racesLeft + ' race' + (cur.racesLeft !== 1 ? 's' : '') + ' left' : ''} — Fit ${cur.fit} <span style="color:#9ca3af;font-size:9px;">(now ${cur.now} · ceil ${cur.ceiling})</span>`);
  v += mkRow(candName, `${candProf.overall != null ? 'OA ' + candProf.overall + ', ' : ''}age ${candProf.age ?? '?'}, ask $${ask.toLocaleString()} — Fit ${cand.fit} <span style="color:#9ca3af;font-size:9px;">(now ${cand.now} · ceil ${cand.ceiling})</span>`);
  v += `<div style="font-size:11px;font-weight:700;color:${col};margin-top:4px;">${cmp.verdict} — Fit ${sg(cmp.dFit)} (now ${sg(cmp.dNow)} · ceiling ${sg(cmp.dCeil)})${cmp.notes.length ? ' · ' + cmp.notes.join(', ') : ''}</div>`;
  if (cur.racesLeft != null && cur.racesLeft > 0 && cur.salary) v += `<div style="font-size:9px;color:#f59e0b;margin-top:2px;">Replacing him now also costs $${Math.round(cur.salary * cur.racesLeft / 2).toLocaleString()} compensation (half his salary × ${cur.racesLeft} race${cur.racesLeft !== 1 ? 's' : ''} left).</div>`;
  if (cmp.dFit <= -2) v += `<div style="font-size:9px;color:#ef4444;margin-top:2px;">You already have a better-graded driver — don't spend the offer cost on a downgrade unless you need a stopgap.</div>`;
  h += mkSection(`This driver vs your current driver (${esc(lg)} targets)`, v);
  }
  }
  } catch (e) { logDebug('[GPRO][offer] vs-current comparison failed: ' + e.message); }
  body(h);
  } catch (err) {
  body(mkRec(`<strong>Error:</strong> ${err.message}`, 'bad'));
  }
  }

  // ============================================================
  // INIT
  // ============================================================
  async function init() {
  const page = detectPage();
 // A form POST inside an autopilot frame can land on a page the router doesn't know - it still
 // has to report back.
 if (!page) { autopilotFrameHook(); tabRunHook().catch((e) => { logError('tab run', e); saveTabRun(null); }); return; }
 const PAGE_TITLES = {
 home: 'GPRO Dashboard',
 qualify1: 'Q1 Advisor',
 qualify2: 'Q2 Advisor',
 raceSetup: 'Race Advisor',
 updateCar: 'Car Advisor',
staff: 'Staff Advisor',
  training: 'Training Advisor',
  testing: 'Testing Advisor',
  marketDrivers: 'Driver Market Advisor',
 marketTDs: 'TD Market Advisor',
   negotiations: 'Sponsor Advisor',
   negotiateSponsor: 'Sponsor Negotiation Advisor',
   driverOffer: 'Driver Offer Advisor',
   raceAnalysis: 'Race Log',
  };
 createPanel(PAGE_TITLES[page] || 'GPRO Strategy Tool');
 // Show loading progress
 const loadingMsgs = {
 home: 'Fetching Practice, Track, Driver, Office, Car, Testing...',
 qualify1: 'Fetching Practice, Track, Driver, Office, Car...',
 qualify2: 'Fetching Practice, Track, Driver, Office, Car...',
 raceSetup: 'Fetching Practice, Track, Testing, Driver, Office, Car...',
 updateCar: 'Fetching Car + Track data...',
 staff: 'Fetching Staff & Facilities data...',
training: 'Parsing driver training data...',
  testing: 'Fetching Practice, Testing, Driver archives...',
  marketDrivers: 'Fetching available drivers...',
 marketTDs: 'Fetching available TDs...',
 negotiations: 'Loading sponsor data...',
 };
 body(`<div style="text-align:center;padding:26px 12px;">
 <div style="color:${PALETTE.text};font-size:13px;font-weight:700;margin-bottom:6px;">Loading ${PAGE_TITLES[page] || 'data'}...</div>
 <div style="color:${PALETTE.textMuted};font-size:10px;">${loadingMsgs[page] || 'Fetching data...'}</div>
 <div style="margin-top:14px;height:4px;background:${PALETTE.borderSoft};border-radius:4px;overflow:hidden;">
 <div style="height:100%;background:linear-gradient(90deg,${PALETTE.accent},${PALETTE.warm});animation:gpro-loading 1.4s ease-in-out infinite;border-radius:4px;width:55%;"></div>
 </div>
 </div>
 <style>@keyframes gpro-loading{0%{transform:translateX(-120%)}100%{transform:translateX(280%)}}</style>`);
 try {
 if (page === 'home') {
 await renderHome();
 } else if (page === 'qualify1' || page === 'qualify2') {
 // Weather + car setup/levels/wear are
 // directly readable off this exact page (Qualify.asp/Qualify2.asp show their own "Setup
 // related parts" table and weather widget). Track/Driver/Staff/Suppliers have no live-DOM
 // substitute on THIS page, but getDataDomOnly still resolves them from the DOM-fed stale
 // cache (populated by runPassiveCapture/backgroundCaptureAuxPages visiting/background-
 // fetching TrackDetails.asp/DriverProfile.asp/StaffAndFacilities.asp/Suppliers.asp) -
 // staff conc/stress for the pit-time calc come from StaffAndFacilities.asp, the TD from the
 // home page's TDProfile.asp link (buildStaffTdInfo).
 const practice = getDataDomOnly('/Practice', buildLivePracticeDOM), track = resolveRaceTrack(getDataDomOnly('/TrackProfile'), practice && practice.trackName);
 const driver = getDataDomOnly('/DriProfile'), staff = getDataDomOnly('/StaffAndFacilities');
 const car = getDataDomOnly('/UpdateCar', parseQualifyCarDOM), supplierData = getDataDomOnly('/TyreSuppliers');
 const supplier = resolveActiveSupplier(supplierData);
 const staffTd = buildStaffTdInfo(staff);
 renderQualify(practice, track, driver, supplier, page === 'qualify2', mergeWithCachedCarData(car), staffTd);
 } else if (page === 'raceSetup') {
 // Same DOM-only policy as Qualify above, plus Testing (fuel-stint data) now has a real
 // parser (parseTestingDOM) fed by visiting/background-fetching Testing.asp, so it's
 // DOM-only too - Office remains the one confirmed no-DOM-source exception.
  const practice = getDataDomOnly('/Practice', buildLivePracticeDOM), track = resolveRaceTrack(getDataDomOnly('/TrackProfile'), practice && practice.trackName);
  const testing = getDataDomOnly('/Testing', parseTestingDOM), driver = getDataDomOnly('/DriProfile');
  const staff = getDataDomOnly('/StaffAndFacilities'), car = getDataDomOnly('/UpdateCar');
  const supplierData = getDataDomOnly('/TyreSuppliers'), leagueInfo = await detectLeagueFresh();
  const supplier = resolveActiveSupplier(supplierData);
  const staffTd = buildStaffTdInfo(staff);
  renderRaceSetup(practice, track, testing, driver, supplier, mergeWithCachedCarData(car), staffTd, leagueInfo.league);
 } else if (page === 'updateCar') {
 // DOM-only for car data: UpdateCar.asp's own "Setup related parts" table already gives
 // levels/wear/cash/upgrade-options, and renderUpdateCar's own parseUpdateCarDOM() merge
 // always prefers DOM values anyway (see that function) - so starting from an empty/cached
 // base and letting the merge populate it skips a real API call entirely for a page we're
 // always physically on when this runs. getCachedCarData() (this project's separate
 // long-lived DOM-fed car cache, populated by prior visits to this same page) is the base
 // rather than {} purely for continuity if any single DOM field is momentarily unreadable.
  const [capturedTrack, driver, leagueInfo] = await Promise.all([
  getDataDomOnly('/TrackProfile'), getDataDomOnly('/DriProfile'), detectLeagueFresh()
  ]);
  const track = resolveRaceTrack(capturedTrack, (nextRaceInfo() || {}).track);
  const car = getCachedCarData() || {};
  renderUpdateCar(car, track, driver, leagueInfo.league);
 } else if (page === 'staff') {
 // Real bug fixed 2026-07-19: this branch was fetching /Office, but staff skills and
 // facility levels live on /StaffAndFacilities (CLAUDE.md already documented this exact
 // /Office-vs-/StaffAndFacilities mix-up once before for a different call site - this one
 // had the same mistake, unnoticed because /Office's fields happened not to throw, they
 // just silently produced an all-undefined staff object). Now DOM-only via the expanded
 // parseStaffFacilitiesDOM (we're always physically on StaffAndFacilities.asp here).
  const [staff, leagueInfo] = await Promise.all([
  Promise.resolve(getDataDomOnly('/StaffAndFacilities', parseStaffFacilitiesDOM)),
  detectLeagueFresh(),
  ]);
  if (!staff) {
  body(mkRec('No staff/facilities data found on this page yet. If this page just loaded, wait a moment and click Retry.', 'warn') +
  `<div style="margin-top:8px;"><button id="gpro-retry" style="background:#374151;color:#d1d5db;border:none;padding:5px 14px;border-radius:6px;cursor:pointer;font-size:12px;">Retry</button></div>`);
  setTimeout(() => { document.getElementById('gpro-retry')?.addEventListener('click', () => location.reload()); }, 100);
  return;
  }
  renderStaff(staff, leagueInfo.league);
  } else if (page === 'training') {
  const leagueInfo = await detectLeagueFresh();
  renderTraining(leagueInfo.league);
  } else if (page === 'testing') {
  const leagueInfo = await detectLeagueFresh();
  renderTesting(leagueInfo.league);
  } else if (page === 'marketDrivers' || page === 'marketTDs') {
  renderMarketPage(page === 'marketDrivers' ? 'drivers' : 'tds');
   } else if (page === 'negotiations') {
   renderSponsorOverview();
   } else if (page === 'negotiateSponsor') {
   renderNegotiateSponsor();
   } else if (page === 'driverOffer') {
   renderDriverOffer();
   } else if (page === 'raceAnalysis') {
   renderRaceAnalysis();
   }
 autopilotFrameHook();
 // Pre-fill (switch "prefill", ON unless turned off): on a form page the user opened, the visible
 // boxes/dropdowns get the advisor's values - nothing is submitted; the user presses the game's
 // own button.
 if (!IN_AUTO_FRAME && window.top === window && pilotState().prefill !== false) {
 // Not facilities: they share StaffAndFacilities' one form with staff training, so pre-filled
 // upgrade selects would go along with a "Train staff" click. Not testing: each stint is a decision.
 Object.keys(PAGE_PLANS).filter((k) => !PAGE_PLANS[k].skip && k !== 'testing' && k !== 'facilities').forEach((k) => fillForm(PAGE_PLANS[k], document));
 if (page === 'qualify1' || page === 'qualify2') mirrorDrivenSession(document, page === 'qualify2' ? 2 : 1);
 }
 pilotDock.mount();
 tabRunHook().catch((e) => { logError('tab run', e); saveTabRun(null); });
 if (!tabRunState()) setTimeout(() => pilotDock.background(page), 5000);
 } catch (err) {
 body(mkRec(`<strong>Error:</strong> ${err.message}`, 'bad') +
 `<div style="margin-top:8px;display:flex;gap:6px;">` +
 `<button id="gpro-retry" style="background:#374151;color:#d1d5db;border:none;padding:5px 14px;border-radius:6px;cursor:pointer;font-size:12px;">Retry</button>` +
 `<button id="gpro-cfg" style="background:#374151;color:#d1d5db;border:none;padding:5px 14px;border-radius:6px;cursor:pointer;font-size:12px;">Settings</button></div>`);
 setTimeout(() => {
 document.getElementById('gpro-retry')?.addEventListener('click', init);
 document.getElementById('gpro-cfg')?.addEventListener('click', showSettingsModal);
 }, 100);
 }
 }

 function createPanel(title) {
 injectGlobalStyles();
 const existing = document.getElementById('gpro-panel');
 if (existing) existing.remove();
 const panelTitle = title || 'GPRO Strategy Tool';
 const d = document.createElement('div');
 d.id = 'gpro-panel';
 d.setAttribute('style', ST.panel);
 d.innerHTML = `<div id="gpro-hdr" style="${ST.header}"><h3 style="${ST.headerH3}">${panelTitle}</h3><div style="display:flex;align-items:center;gap:2px;"><span id="gpro-col" class="gpro-icon-btn" style="font-size:14px;" title="Collapse/Expand">▼</span><span id="gpro-cls" class="gpro-icon-btn" style="font-size:16px;" title="Close">×</span></div></div><div id="gpro-bdy" style="${ST.body}"><div style="${ST.loading}">Loading data...</div></div>`;
 document.body.appendChild(d);
 // Collapse toggle
 const colBtn = document.getElementById('gpro-col');
 const bdy = document.getElementById('gpro-bdy');
 let collapsed = false;
 colBtn.addEventListener('click', () => {
 collapsed = !collapsed;
 bdy.style.transition = 'opacity 0.15s ease';
 bdy.style.opacity = collapsed ? '0' : '1';
 setTimeout(() => { bdy.style.display = collapsed ? 'none' : 'block'; }, collapsed ? 150 : 0);
 colBtn.textContent = collapsed ? '▶' : '▼';
 d.style.maxHeight = collapsed ? '50px' : '88vh';
 });
 // Close button
 document.getElementById('gpro-cls').addEventListener('click', () => {
 d.style.transition = 'opacity 0.15s ease, transform 0.15s ease';
 d.style.opacity = '0';
 d.style.transform = 'translateY(-6px)';
 setTimeout(() => { d.style.display = 'none'; }, 150);
 });
 // Drag
 const hdr = document.getElementById('gpro-hdr');
 let ox, oy, drag = false;
 hdr.addEventListener('mousedown', e => { drag = true; ox = e.clientX - d.getBoundingClientRect().left; oy = e.clientY - d.getBoundingClientRect().top; e.preventDefault(); });
 document.addEventListener('mousemove', e => { if (!drag) return; d.style.left = (e.clientX - ox) + 'px'; d.style.top = (e.clientY - oy) + 'px'; d.style.right = 'auto'; });
 document.addEventListener('mouseup', () => drag = false);
 }

 function body(html) {
 const b = document.getElementById('gpro-bdy');
 if (b) b.innerHTML = html;
 }

 // ============================================================
 // SEASON OVERVIEW — loaded from gpro-data.js
 // ============================================================
 const _currentSeasonTracks = (D.seasons?.[D.currentSeason]?.tracks) || [];
 const SEASON_RACE_LIST = _currentSeasonTracks.map((name, i) => {
 const t = D.tracks?.[name] || {};
 return { id: i + 1, name, laps: t.laps || 0 };
 });
 const TRACK_PROFILES = {};
 if (D.tracks) {
 for (const [name, data] of Object.entries(D.tracks)) {
 TRACK_PROFILES[name] = { overtaking: data.overtaking || 'Normal', grip: data.grip || 'Normal', fuel: data.fuel || 'Medium', tyre: data.tyre || 'Medium', avgTemp: data.avgTemp, ctrGain: data.ctrGain, ctrRace: data.ctrRace, laps: data.laps, wearIntensity: D.trackWearIntensity?.[name] || 1.0 };
 }
 }

 async function renderSeasonOverview() {
 createPanel('Season Overview');
 body(`<div style="${ST.loading}">Loading season data...</div>`);
 try {
 // DOM-only here too (Season Overview only needs the current track's name) - same policy as
 // the rest of the tool.
 const practice = getDataDomOnly('/Practice', buildLivePracticeDOM);
 const track = getDataDomOnly('/TrackProfile');
 const currentTrack = (practice && practice.trackName) || (track && track.trackName) || '?';
 const currentRaceIdx = SEASON_RACE_LIST.findIndex(t => currentTrack.includes(t.name.split(' ')[0]));

 let h = '';
 h += mkSection('Season Overview', `<div style="font-size:10px;color:#9ca3af;">Current race: <strong style="color:#10b981;">${currentTrack}</strong> (Race #${currentRaceIdx + 1 || '?'})</div>`);

 // Season table - Overtaking/Grip/Tyre/Fuel/Avg Temp/CTR Gain are all season-level rollups
 // from GPRO Analyzer season data (GPRO_DATA.tracks via SEASON_TRACKS/TRACK_PROFILES), in the
 // spirit of our Season CTR/PHA/Weather/Wear/Fuel/Tyre tools (reviewed
 // 2026-07-19) - one combined table rather than separate pages per stat.
 const RATING_MAP = { 'Very Low': 0.2, 'Low': 0.4, 'Medium': 0.6, 'High': 0.8, 'Very High': 1.0 };
 let table = `<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:10px;">`;
 table += `<tr style="color:#60a5fa;font-weight:700;"><td style="padding:3px;">#</td><td>Track</td><td>Laps</td><td>OA</td><td>Grip</td><td>Tyre</td><td>Wear</td><td>Fuel</td><td>Strategy</td><td>Avg°C</td><td>CTR Gain</td><td>Status</td></tr>`;
 SEASON_RACE_LIST.forEach((t, i) => {
 const isCurrent = i === currentRaceIdx;
 const isPast = currentRaceIdx >= 0 && i < currentRaceIdx;
 const prof = TRACK_PROFILES[t.name] || {};
 const status = isCurrent ? '<span style="color:#10b981;font-weight:700;">▶ NOW</span>' : isPast ? '<span style="color:#6b7280;">done</span>' : '<span style="color:#60a5fa;">upcoming</span>';
 const bg = isCurrent ? '#10b98122' : 'transparent';
 const tR = RATING_MAP[prof.tyre] || 0.6;
 const fR = RATING_MAP[prof.fuel] || 0.6;
 const tC = tR >= 0.8 ? '#ef4444' : tR >= 0.6 ? '#f59e0b' : '#10b981';
 const fC = fR >= 0.8 ? '#ef4444' : fR >= 0.6 ? '#f59e0b' : '#10b981';
 const wi = prof.wearIntensity || 1.0;
 const wiC = wi >= 1.15 ? '#ef4444' : wi >= 1.05 ? '#f59e0b' : wi >= 0.95 ? '#10b981' : '#3b82f6';
 // Tire strategy recommendation (from Elite calibration data): high tyre wear → more stops/harder compound
 const tyreRating = prof.tyre || 'Medium';
 const recommendedCompound = tyreRating === 'Very High' ? 'Hard' : tyreRating === 'High' ? 'Medium' : tyreRating === 'Medium' ? 'Soft' : 'Soft';
 const estimatedStops = tyreRating === 'Very High' ? '3-4' : tyreRating === 'High' ? '2-3' : tyreRating === 'Medium' ? '1-2' : '1';
 const stratColor = tyreRating === 'Very High' ? '#ef4444' : tyreRating === 'High' ? '#f59e0b' : '#10b981';
 table += `<tr style="background:${bg};"><td style="padding:3px;color:#d1d5db;">${i + 1}</td><td style="color:#d1d5db;">${t.name}</td><td style="text-align:center;">${t.laps || prof.laps || '?'}</td><td style="text-align:center;color:#9ca3af;">${prof.overtaking || '?'}</td><td style="text-align:center;color:#9ca3af;">${prof.grip || '?'}</td><td style="text-align:center;color:${tC};">${mkInlineBar(tR, tC)}${prof.tyre || '?'}</td><td style="text-align:center;color:${wiC};">${mkInlineBar(wi / 1.5, wiC)}${wi.toFixed(2)}x</td><td style="text-align:center;color:${fC};">${mkInlineBar(fR, fC)}${prof.fuel || '?'}</td><td style="text-align:center;font-size:9px;"><span style="color:${stratColor};">${recommendedCompound}</span> <span style="color:#6b7280;">${estimatedStops}st</span></td><td style="text-align:center;color:#9ca3af;">${prof.avgTemp != null ? prof.avgTemp.toFixed(0) + '°' : '?'}</td><td style="text-align:center;color:#9ca3af;">${prof.ctrGain != null ? prof.ctrGain.toFixed(2) + 's/lap' : '?'}</td><td style="text-align:center;">${status}</td></tr>`;
 });
 table += `</table></div>`;
 h += mkSection('All 17 Races', table + `<span style="font-size:9px;color:#6b7280;">Track profiles from GPRO Analyzer season data. Bars show relative severity: <span style="color:#10b981;">Low</span> / <span style="color:#f59e0b;">Medium</span> / <span style="color:#ef4444;">High</span>. Wear is the per-track intensity multiplier (1.0x = average). CTR Gain is seconds/lap at CTR=100.</span>`);

 // Strategy note
 if (currentRaceIdx >= 0) {
 const remaining = SEASON_RACE_LIST.length - currentRaceIdx - 1;
 h += mkSection('Season Progress', `<div style="font-size:11px;color:#d1d5db;">Race ${currentRaceIdx + 1} of ${SEASON_RACE_LIST.length} • ${remaining} races remaining</div>`);
 }

 // Season weather patterns (from Elite seasonal analysis)
 // Shows temperature range and rain risk pattern across the season
 {
 const upcomingTracks = SEASON_RACE_LIST.slice(currentRaceIdx >= 0 ? currentRaceIdx : 0);
 const tempRange = upcomingTracks.map(t => {
 const prof = TRACK_PROFILES[t.name] || {};
 return prof.avgTemp || 25;
 });
 const minTemp = Math.min(...tempRange);
 const maxTemp = Math.max(...tempRange);
 const avgTemp = tempRange.reduce((a, b) => a + b, 0) / tempRange.length;
 const hotRaces = upcomingTracks.filter(t => (TRACK_PROFILES[t.name] || {}).avgTemp >= 30).length;
 const coldRaces = upcomingTracks.filter(t => (TRACK_PROFILES[t.name] || {}).avgTemp <= 10).length;
 let weatherNote = `Upcoming temps: ${minTemp.toFixed(0)}°C to ${maxTemp.toFixed(0)}°C (avg ${avgTemp.toFixed(0)}°C)`;
 if (hotRaces > 0) weatherNote += ` • ${hotRaces} hot race${hotRaces > 1 ? 's' : ''} (≥30°C)`;
 if (coldRaces > 0) weatherNote += ` • ${coldRaces} cold race${coldRaces > 1 ? 's' : ''} (≤10°C)`;
 const weatherColor = avgTemp >= 28 ? '#ef4444' : avgTemp >= 20 ? '#f59e0b' : '#10b981';
 h += mkSection('Season Weather Pattern', `<div style="font-size:10px;color:${weatherColor};padding:4px 8px;background:#1e293b;border-radius:4px;">🌡 ${weatherNote}</div>`);
 }

 // Fuel efficiency rating per track (from Elite fuel models)
 // Shows which tracks are most/least fuel efficient for planning
 {
 const fuelRatings = SEASON_RACE_LIST.map(t => {
 const prof = TRACK_PROFILES[t.name] || {};
 const fuelRating = prof.fuel || 'Medium';
 const fuelMap = { 'Very Low': 0.2, 'Low': 0.4, 'Medium': 0.6, 'High': 0.8, 'Very High': 1.0 };
 return { name: t.name, rating: fuelRating, value: fuelMap[fuelRating] || 0.6 };
 }).sort((a, b) => b.value - a.value);
 const topFuel = fuelRatings.slice(0, 3);
 const bottomFuel = fuelRatings.slice(-3).reverse();
 let fuelHtml = `<div style="font-size:9px;color:#d1d5db;">`;
 fuelHtml += `<div style="margin-bottom:4px;"><span style="color:#ef4444;">⛽ Most fuel-hungry:</span> ${topFuel.map(t => `<span style="color:#f59e0b;">${t.name.split(' ')[0]}</span> (${t.rating})`).join(', ')}</div>`;
 fuelHtml += `<div><span style="color:#10b981;">⛽ Most fuel-efficient:</span> ${bottomFuel.map(t => `<span style="color:#10b981;">${t.name.split(' ')[0]}</span> (${t.rating})`).join(', ')}</div>`;
 fuelHtml += `</div>`;
 h += mkSection('Fuel Efficiency Rating', fuelHtml);
 }

 body(h);
 } catch (err) {
 body(mkRec(`<strong>Error:</strong> ${err.message}`, 'bad'));
 }
 }

 // Sponsor negotiation-answer advice, following the pattern of our SponsorAdvisorService
 // (): that service's own docstring calls its question->characteristic mapping
 // "user-supplied, cross-checked against in-game text" - a analysis-derived heuristic, not an
 // officially confirmed formula, same status as our own heuristics elsewhere
 // (calcDriverStrategyRecommendation). Reimplemented independently from the established mapping
 // (not copied), flagged the same way in the UI. profile fields are 0-6 from the API
 // (NegoSignSponsorProfileResponse), +1 to match the 1-7 scale GPRO shows in-game.
 function calcSponsorAnswerAdvice(profile) {
 if (!profile) return null;
 const c = {
  finances: (parseInt(profile.finances) || 0) + 1,
  expectations: (parseInt(profile.expectations) || 0) + 1,
  patience: (parseInt(profile.patience) || 0) + 1,
  reputation: (parseInt(profile.reputation) || 0) + 1,
  image: (parseInt(profile.image) || 0) + 1,
  negotiation: (parseInt(profile.negotiation) || 0) + 1,
 };
 // Use scraped sponsor answers from gproanalyzer.info as source of truth
 const sa = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.sponsorAnswers) || {};
 const carSpotFor = (image) => (sa.carSpot && sa.carSpot[image]) || (image <= 1 ? 'Front wing' : image === 2 ? 'Rear wing' : image === 3 ? 'Nose' : image <= 5 ? 'Sidepods' : 'Engine cover');
 const expectationFor = (exp) => (sa.expectations && sa.expectations[exp]) || (exp <= 2 ? 'Relegate with cash' : exp <= 4 ? 'Low table position' : exp === 5 ? 'Mid table position' : 'Promotion / top 4 / championship win');
 const popularityFor = (image) => (sa.popularity && sa.popularity[image]) || (image <= 2 ? 'My driver is hated by the fans' : image <= 4 ? 'My driver is not very popular with the fans' : image === 5 ? 'My driver is liked by the fans' : image === 6 ? 'My driver is quite popular with the fans' : 'My driver is a favourite of the fans');
 const amountFor = (pat) => (sa.amount && sa.amount[pat]) || (pat <= 2 ? 'OK' : pat <= 4 ? 'A bit too low' : pat <= 6 ? 'Far too low' : 'Unacceptable');
 const durationFor = (pat) => (sa.duration && sa.duration[pat]) || (pat <= 4 ? 'OK' : pat <= 6 ? 'A bit too low' : 'Far too low');
 return {
  characteristics: c,
  answers: {
  'Which area of the car would our advertisement be placed on?': carSpotFor(c.image),
  'What are you expecting to achieve next season?': expectationFor(c.expectations),
  'How popular is your driver with the fans?': popularityFor(c.image),
  'What do you think of the amount per race we proposed?': amountFor(c.patience),
   'What do you think of the contract duration we proposed?': durationFor(c.patience),
   },
  };
 }

 // ============================================================
 // RENDER: NEGOTIATE SPONSOR (NegotiateSponsor.asp)
 // ============================================================
 // Live-advisor shown when the manager is actually on a single sponsor's
 // negotiation page. Reads the questions the sponsor is asking (DOM parse),
 // then recommends the ideal answer for each, weighing:
 //   * the sponsor's own characteristics (finances/expectations/patience/image)
 //   * the manager's league ambition (from current league + where promotion/
 //     relegation sit) so e.g. "what do you expect next season?" matches a
 //     realistic goal rather than a generic pick.
 // Backend reason, simple copy-answer UI.
 async function renderNegotiateSponsor() {
 createPanel('Sponsor Negotiation Advisor');
 body(`<div style="${ST.loading}">Reading negotiation...</div>`);
 try {
 const data = parseNegotiateSponsorDOM(document);
 // Start page (not negotiating yet): the autopilot only comes here for the sponsor it picked.
 const startBtn = document.querySelector('[name="btnStartNego"]');
 if (startBtn) publishPlan('sponsorStart', { form: 0, submit: 'btnStartNego', fields: {}, sig: 'start', summary: `started negotiations with ${(data && data.sponsorName) || 'the sponsor'}` });
 if (!data || !data.questions.length) {
  body(mkRec('No negotiation questions found on this page. If this just loaded, wait a moment and click Retry.', 'warn') +
   `<div style="margin-top:8px;"><button id="gpro-retry" style="background:#374151;color:#d1d5db;border:none;padding:5px 14px;border-radius:6px;cursor:pointer;font-size:12px;">Retry</button></div>`);
  setTimeout(() => { document.getElementById('gpro-retry')?.addEventListener('click', () => location.reload()); }, 100);
  return;
 }
 let h = '';
 const sc = data.characteristics || {};
 h += mkSection('Sponsor', mkRow('Sponsor', data.sponsorName || '?') +
  (data.progress ? mkRow('Negotiation Progress', `${data.progress}%`) : ''));

 // Show all 6 sponsor characteristics up front so the user can see they drive the advice.
 const charOrder = [
  ['finances', 'Finances'], ['expectations', 'Expectations'], ['patience', 'Patience'],
  ['reputation', 'Reputation'], ['image', 'Image'], ['negotiation', 'Negotiation'],
 ];
 const hasChars = charOrder.some(([k]) => sc[k] != null);
 if (hasChars) {
  let charHtml = '<div style="display:flex;flex-wrap:wrap;gap:4px;">';
  charOrder.forEach(([k, label]) => {
   const v = sc[k];
   const color = v == null ? '#6b7280' : v >= 6 ? '#10b981' : v >= 4 ? '#f59e0b' : '#ef4444';
   charHtml += `<div style="padding:3px 7px;background:#1e293b;border-radius:4px;font-size:9px;border:1px solid #334155;"><span style="color:#9ca3af;">${label}:</span> <span style="color:${color};font-weight:700;">${v ?? '?'}</span><span style="color:#6b7280;">/7</span></div>`;
  });
  charHtml += '</div>';
  h += mkSection('Sponsor Profile (characteristics)', charHtml +
   `<span style="font-size:9px;color:#6b7280;">Each is a 1-7 scale. Higher finances/reputation = deeper pockets/prestige; higher negotiation = tougher to please; higher expectations = wants more from you; lower patience = answer & move fast. These drive every reply below.</span>`);
 }

  // Manager's realistic season goal (context for "what to expect next season").
  // Trains off current league + its target OA / promotion posture so the pick is
  // grounded in the manager's own ambition, not a coin-flip.
  const leagueInfo = await detectLeagueFresh();
  const league = leagueInfo.league || (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.currentLeague) || 'Amateur';
 const lgCfg = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.leagues) ? GPRO_DATA.leagues[league] : null;
 const managerGoal = lgCfg && lgCfg.resetsEachSeason
  ? 'Promotion / top 4 / championship win'
  : 'Mid table position / consolidate';
 const sa = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.sponsorAnswers) || {};
 const c = data.characteristics || {};

 const recommended = {};
 h += mkSection('Recommended Answers',
  data.questions.map(q => {
   // Map sponsor characteristics -> chosen answer, adjusted by manager context.
   let answer = '';
   let why = '';
   if (q.question.includes('Which area of the car')) {
   const image = c.image || 4;
   answer = (sa.carSpot && sa.carSpot[image]) || (image <= 1 ? 'Front wing' : image === 2 ? 'Rear wing' : image === 3 ? 'Nose' : image <= 5 ? 'Sidepods' : 'Engine cover');
   why = `Sponsor category: ${data.sponsorCategory || 'unknown'}; image characteristic is ${image}, which selects the sponsor's preferred placement.`;
   } else if (q.question.includes('expecting to achieve')) {
   // Match the answer to the sponsor's expectation characteristic where available,
   // else fall back to the manager's realistic goal.
   const exp = c.expectations;
   answer = (exp && sa.expectations && sa.expectations[exp]) ? sa.expectations[exp] : managerGoal;
   why = exp
   ? `Sponsor's expectation level is ${exp}/7 - answer to match so the negotiation keeps progressing.${c.finances >= 6 ? ' They have deep pockets (finances ' + c.finances + '/7), so promising a strong finish is credible.' : ''}`
   : `Based on your ${league} league posture: ${answer.toLowerCase()} is a realistic, credible goal.`;
   } else if (q.question.includes('popular is your driver')) {
   // Reputation + driver charisma weigh how the sponsor perceives your driver's appeal.
   const driverSnapshot = getStaleData('/DriProfile');
   const driver = driverSnapshot && driverSnapshot.data ? driverSnapshot.data : {};
   const driverNote = driver.charisma != null || driver.reputation != null || driver.experience != null
    ? ' Driver context: charisma ' + (driver.charisma ?? '?') + ', reputation ' + (driver.reputation ?? '?') + ', experience ' + (driver.experience ?? '?') + '.'
    : ' Driver profile cache unavailable; refresh your own driver profile for a driver-specific check.';
   const popularity = c.image || 4;
   answer = (sa.popularity && sa.popularity[popularity]) || 'My driver is not very popular with the fans';
   const reputationNote = c.reputation >= 6 ? ` High sponsor reputation (${c.reputation}/7) means they care about image - frame your driver positively.` : (c.reputation != null ? ` Sponsor reputation ${c.reputation}/7.` : '');
   why = `Chosen from the sponsor's image/perception rating.${reputationNote}${driverNote}`;
   } else if (q.question.includes('amount per race')) {
   const pat = c.patience;
   answer = (sa.amount && sa.amount[pat]) || 'A bit too low';
   why = `Sponsor patience is ${pat}/7; the amount answer tracks their patience to keep the deal alive. Mixture of finances ${c.finances ?? '?'} and negotiation ${c.negotiation ?? '?'} shows how hard you can push on money.`;
   } else if (q.question.includes('contract duration')) {
   const pat = c.patience;
   answer = (sa.duration && sa.duration[pat]) || 'OK';
   why = `Sponsor patience is ${pat}/7; a patient sponsor accepts longer terms, an impatient one wants a short commitment. Negotiation ${c.negotiation ?? '?'}/7 shows how much room you have.`;
   } else {
   answer = 'Match the sponsor\u2019s stated preference (consistent with your plans)';
   why = 'No specific guidance matched this question - answer honestly and consistently to protect reputation.';
   }
   recommended[q.question] = answer;
   return `<div style="margin:6px 0;padding:6px;background:#1e293b;border-radius:4px;">` +
    `<div style="font-size:10px;color:#60a5fa;font-weight:700;margin-bottom:2px;">${q.question}</div>` +
    `<div style="font-size:11px;color:#10b981;font-weight:600;">Ideal reply: ${answer}</div>` +
    `<div style="font-size:9px;color:#6b7280;margin-top:2px;">${why}</div>` +
    (q.options && q.options.length ? `<div style="font-size:9px;color:#9ca3af;margin-top:3px;">Options: ${q.options.join(' • ')}</div>` : '') +
    `</div>`;
  }).join('') +
  `<span style="font-size:9px;color:#f59e0b;">Answering before the next race keeps the negotiation moving; answer honestly and consistently to protect reputation.</span>`);

 // Autopilot: the question waiting on this page (a radio group named `answer`, live 2026-11-01)
 // gets the recommended reply - matched to the page's own option text, never invented.
 const pendingQ = document.querySelector('input[name="answer"]') && data.questions.find((q) => q.options && q.options.length);
 if (pendingQ) {
 const want = recommended[pendingQ.question] || '';
 const hit = pendingQ.options.find((o) => o.toLowerCase().indexOf(want.toLowerCase()) === 0) || pendingQ.options.find((o) => want && o.toLowerCase().indexOf(want.toLowerCase()) !== -1);
 publishPlan('sponsorAnswer', { form: 0, submit: '@submit', fields: hit ? { answer: { text: hit } } : {}, meta: { question: pendingQ.question },
 skip: hit ? null : `recommended "${want}" isn't one of the page's options for "${pendingQ.question}"`,
 sig: hit || '', summary: `${data.sponsorName || 'sponsor'}: "${pendingQ.question}" → ${hit}` });
 }

 body(h);
 } catch (err) {
 body(mkRec(`<strong>Error:</strong> ${err.message}`, 'bad'));
 }
 }

 // ============================================================
 // RENDER: SPONSOR OVERVIEW (menu command, /NegOverview)
 // ============================================================
 // Surfaces GPRO's own /NegOverview data (car spots, ongoing negotiations, recent sponsor
 // messages), plus a per-sponsor negotiation-answer suggestion (calcSponsorAnswerAdvice) for any
 // negotiation GPRO itself flags as needing attention - fetched via /NegotiateSponsor?id=, one
 // call per flagged negotiation (bounded by GPRO's own maxNegotiations, typically <=5). The
 // suggestion is explicitly labelled as a analysis-derived heuristic (see
 // calcSponsorAnswerAdvice), not an officially confirmed formula.
 async function renderSponsorOverview() {
 createPanel('Sponsor Overview');
 body(`<div style="${ST.loading}">Loading sponsor data...</div>`);
 try {
 const neg = getDataDomOnly('/NegOverview') || {};
 if (!neg || !neg.carSpots) {
  body(mkRec('No sponsor data available. Visit NegotiationsOverview.asp once to capture data.', 'warn'));
  return;
 }
 let h = '';

 const spots = neg.carSpots || [];
 const taken = neg.carSpotsTaken != null ? neg.carSpotsTaken : spots.filter(s => s.sponsorId).length;
 const negsForBoard = neg.ongNegs || [];
 const attentionCount = negsForBoard.filter(n => n.attention).length;
 h += mkDecisionBoard([
 spots.length ? { id: 'gpro-sec-sponsor-spots', label: 'Car Spots', verdict: `${taken}/${spots.length}`, tone: taken === spots.length ? 'good' : taken === 0 ? 'bad' : 'warn' } : null,
 { id: 'gpro-sec-sponsor-negs', label: 'Negotiations', verdict: negsForBoard.length ? `${negsForBoard.length} active` : 'none', tone: attentionCount > 0 ? 'warn' : 'info' },
 ]);
 let spotsTable = `<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:10px;">`;
 spotsTable += `<tr style="color:#60a5fa;font-weight:700;"><td style="padding:3px;">Car Spot</td><td>Sponsor</td><td>Amount</td><td>Races Left</td><td>Satisfaction</td></tr>`;
 spots.forEach(s => {
 const empty = !s.sponsorId;
 const bg = empty ? 'transparent' : '#10b98111';
 spotsTable += `<tr style="background:${bg};"><td style="padding:3px;color:#d1d5db;">${s.carSpotName || '?'}</td><td style="color:${empty ? '#6b7280' : '#f9fafb'};">${empty ? '(empty)' : s.name}</td><td style="text-align:center;color:#9ca3af;">${empty ? '-' : (typeof s.amount === 'number' ? '$' + s.amount.toLocaleString() : s.amount)}</td><td style="text-align:center;color:#9ca3af;">${s.racesLeft}</td><td style="text-align:center;color:#9ca3af;">${s.satisfaction}</td></tr>`;
 });
 spotsTable += `</table></div>`;
 h += mkSection(`Car Spots (${taken}/${spots.length} filled)`, spotsTable, 'gpro-sec-sponsor-spots');

 const negs = neg.ongNegs || [];
 if (negs.length) {
 let negTable = `<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:10px;">`;
 negTable += `<tr style="color:#60a5fa;font-weight:700;"><td style="padding:3px;">Sponsor</td><td>Spot</td><td>Amount</td><td>Duration</td><td>Progress</td><td>Priority</td><td>Contested</td></tr>`;
 negs.forEach(n => {
 const needsAttention = !!n.attention;
 negTable += `<tr style="${needsAttention ? 'background:#f59e0b22;' : ''}"><td style="padding:3px;color:#d1d5db;">${needsAttention ? '⚠️ ' : ''}${n.name}</td><td style="color:#9ca3af;">${n.carSpotName || '?'}</td><td style="text-align:center;color:#9ca3af;">${typeof n.amount === 'number' ? '$' + n.amount.toLocaleString() : n.amount}</td><td style="text-align:center;color:#9ca3af;">${n.duration}</td><td style="text-align:center;color:#9ca3af;">${n.progress}</td><td style="text-align:center;color:#9ca3af;">${n.priority}</td><td style="text-align:center;color:#9ca3af;">${n.contested}</td></tr>`;
 });
 negTable += `</table></div>`;
 h += mkSection('Ongoing Negotiations', negTable + `<span style="font-size:9px;color:#6b7280;">⚠️ = GPRO flags this negotiation as needing your attention (a question is pending or progress stalled).</span>`, 'gpro-sec-sponsor-negs');

 // Per-sponsor negotiation-answer advice - only for negotiations GPRO itself flags as
 // needing attention, from each negotiation's captured page (bounded by GPRO's maxNegotiations, usually <=5).
 const flagged = negs.filter(n => n.attention && n.sponsorId);
 if (flagged.length) {
 const profiles = flagged.map(n => getDataDomOnly(`/NegotiateSponsor?id=${n.sponsorId}`));
 let adviceHtml = '';
 flagged.forEach((n, i) => {
 const advice = calcSponsorAnswerAdvice(profiles[i]);
 if (!advice) return;
 adviceHtml += `<div style="margin:6px 0;padding:6px;background:#1e293b;border-radius:4px;">`;
 adviceHtml += `<div style="color:#60a5fa;font-weight:700;font-size:11px;margin-bottom:4px;">${n.name}</div>`;
 Object.entries(advice.answers).forEach(([q, a]) => {
 adviceHtml += mkRow(q, `<strong style="color:#10b981;">${a}</strong>`);
 });
 adviceHtml += `</div>`;
 });
 if (adviceHtml) {
 h += mkSection('Suggested Negotiation Answers', adviceHtml +
 `<div style="font-size:9px;color:#f59e0b;margin-top:4px;">analysis-derived heuristic (our own established mapping) - not an officially confirmed GPRO formula. Only shown for questions actually pending; GPRO doesn't always ask all 5.</div>`,
 'gpro-sec-sponsor-advice');
 }
 }
 } else {
 h += mkSection('Ongoing Negotiations', mkRec('No active negotiations.', 'info'));
 }

 const comms = neg.comms || [];
 if (comms.length) {
 let commsHtml = '';
 comms.slice(0, 10).forEach(c => {
 commsHtml += `<div style="font-size:10px;color:#d1d5db;margin:4px 0;padding-left:6px;border-left:2px solid #374151;">${c.msg}<div style="font-size:9px;color:#6b7280;">${c.dt || ''}${c.season ? ` - S${c.season} R${c.race}` : ''}</div></div>`;
 });
 h += mkSection('Recent Sponsor Messages', commsHtml);
 }

 h += `<div style="font-size:9px;color:#6b7280;margin-top:4px;">Car spots/negotiations/messages are GPRO's own data. Negotiation-answer suggestions (above, when shown) are a analysis-derived heuristic, not an officially confirmed formula - use judgment.</div>`;

 body(h);
 wireDecisionBoard();
 } catch (err) {
 body(mkRec(`<strong>Error:</strong> ${err.message}`, 'bad'));
 }
 }

  // ============================================================
  // RENDER: DRIVER & TD MARKET (menu command, /AvailDrivers + /AvailTDs)
  // ============================================================
  // Read-only market browser. Default (unauthenticated-filter) response only: /AvailDrivers and
  // /AvailTDs support skill/range filtering but those query params are GPRO-Supporters-only per
  // the API spec, so this shows GPRO's own default page (OA-descending, ~20 results, capped at
  // the token account's league). Value column is plain arithmetic (OA per $1M salary).
  // DOM-only parser - per user request these must never call the API. Matches table columns by
  // header text (multiple fallback spellings) since column order/labels haven't been captured
  // live for every league. UNVERIFIED against a live page, flag if wrong.
  function parseAvailListDOM(root, idKey) {
 root = root || document;
 try {
 const table = Array.from(root.querySelectorAll('table')).find(t => /Overall|OA/i.test(t.textContent) && t.querySelector('a[href*="ID="]'));
 if (!table) return null;
 const headerCells = Array.from(table.querySelectorAll('tr')[0] ? table.querySelectorAll('tr')[0].querySelectorAll('th,td') : []);
 const colFor = (labels) => headerCells.findIndex(c => labels.some(l => c.textContent.trim().toLowerCase().replace(/[.:]/g, '') === l));
 const idxOA = colFor(['overall', 'oa']);
 const idxAge = colFor(['age']);
 const idxSignFee = colFor(['minimal signing fee', 'signing fee', 'sign fee']);
 const idxSalary = colFor(['minimal salary', 'salary']);
 const idxOffers = colFor(['offers']);
 const rows = [];
 table.querySelectorAll('tr').forEach((tr, i) => {
 if (i === 0) return; // header row
 const link = tr.querySelector('a[href*="ID="]');
 if (!link) return;
 const idMatch = link.getAttribute('href').match(/ID=(\d+)/i);
 if (!idMatch) return;
 const cells = tr.querySelectorAll('td');
 const cellText = (idx) => (idx >= 0 && cells[idx]) ? cells[idx].textContent.trim() : null;
 const row = { name: link.textContent.trim() };
 row[idKey] = parseInt(idMatch[1]);
 row.OA = cellText(idxOA);
 row.age = cellText(idxAge);
 row.signFee = cellText(idxSignFee);
 row.salary = cellText(idxSalary);
 row.offers = cellText(idxOffers);
 // Captured so full-stat scraping can discover the real TD profile page URL from the live
 // link itself instead of guessing it (driver profile URL - DriverProfile.asp - is already
 // confirmed elsewhere in this file; TD's was not, until now).
 row.profileHref = link.getAttribute('href');
 rows.push(row);
 });
  return rows.length ? rows : null;
  } catch (e) { return null; }
  }

  // Safety cap on how many market pages fetchRemainingMarketPages will auto-fetch. Real bug fixed
  // 2026-08-11: this was 15, silently assumed on a guessed ~20 rows/page - but GPRO actually pages
  // at 50 rows/page, and a live Rookie market was observed with 92 total pages (~4600 candidates,
  // confirmed by the user manually reaching page 10 and finding drivers our crawl had missed - our
  // own "750 listed" = exactly 15 pages * 50 rows, i.e. we were hitting this cap and silently
  // treating it as end-of-market, not GPRO's own "next page is empty" signal). Raised to 250 (up to
  // ~12,500 candidates) with real headroom above anything observed live; the empty-page stop
  // condition below is still what normally ends the crawl well before this cap is ever hit.
  const MARKET_PAGE_FETCH_MAX = 250;

  // Fetches every remaining page of the market list in the background so the shortlist/filter bar
  // covers the WHOLE market, not just whichever page the user happened to land on. Real user
  // complaint (2026-08-11): "why can the filter not filter out every driver... it clearly only
  // filters the drivers on that page" - clicking Apply on AvailDrivers.asp used to only ever see
  // that one page's ~20 rows, so a candidate who'd pass the filter but happened to sit on page 3
  // was invisible unless the user manually paged there first and re-applied. Page 1 is the live DOM
  // already parsed by the caller. Probes page 2 alone first (most leagues' markets fit on a single
  // page, so this avoids firing a whole batch of requests that would all come back empty in the
  // common case); once page 2 proves non-empty, continues in NET_CONCURRENCY-bounded batches (same
  // politeness pattern as scanCandidatesFullStats), stopping the moment any page in a batch comes
  // back with zero rows - real HTTP page loads, never the API, so this never touches the per-race
  // token budget.
  // `onProgress(pagesFetchedSoFar, candidatesSoFar)` (optional) fires after each batch so the
  // caller can show live progress - a 90+ page market takes real time to crawl, and a static
  // "Loading..." message left the user unable to tell it was actually working (see the page-10
  // report above) versus silently stuck.
  // `oaMinCutoff` (optional, added 2026-08-12): GPRO returns market rows OA-descending, so once a
  // fetched page's HIGHEST OA already falls below this threshold, every further page can only be
  // lower still - no point fetching them. Lets a narrow OA-range filter (e.g. Rookie's sourced
  // 75-85) turn a 92-page crawl into a handful of pages instead of the whole market, without
  // needing GPRO's own supporter-gated MinOA/MaxOA params (which this project deliberately doesn't
  // rely on - see the "considered but did NOT implement" note elsewhere in CLAUDE.md).
  async function fetchRemainingMarketPages(type, idKey, onProgress, oaMinCutoff, knownIds) {
  const basePath = type === 'drivers' ? 'AvailDrivers.asp' : 'AvailTechDirectors.asp';
  // GPRO does NOT return an empty page past the end - it wraps back to page 1 (verified live
  // 2026-12-13: an Amateur market ended around page 22 and page 25 repeated page 1's drivers).
  // The old empty-page stop never fired, so the crawl ran to the page cap on duplicates. Track
  // every id seen (page 1 included) and stop a page that brings nothing new.
  const seenIds = new Set((knownIds || []).map(String));
  const pageIsAllSeen = (rowsOnPage) => rowsOnPage.length > 0 && rowsOnPage.every((r) => seenIds.has(String(r[idKey])));
  const rememberPage = (rowsOnPage) => rowsOnPage.forEach((r) => seenIds.add(String(r[idKey])));
  const belowCutoff = (rowsOnPage) => oaMinCutoff != null && rowsOnPage.every(r => (parseFloat(r.OA) || 0) < oaMinCutoff);
  const fetchOnePage = async (p) => {
  try {
  const html = await fetchPageHTML(`${basePath}?Page=${p}`);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return parseAvailListDOM(doc, idKey);
  } catch (e) { logError(`market page ${p} fetch failed:`, e.message); return null; }
  };
  const collected = [];
  const page2 = await fetchOnePage(2);
  if (!page2 || !page2.length) return collected;
  if (pageIsAllSeen(page2)) return collected;
  rememberPage(page2);
  collected.push(...page2);
  if (onProgress) onProgress(2, collected.length);
  if (belowCutoff(page2)) return collected;
  let page = 3;
  while (page <= MARKET_PAGE_FETCH_MAX) {
  const batchPages = [];
  for (let i = 0; i < NET_CONCURRENCY && (page + i) <= MARKET_PAGE_FETCH_MAX; i++) batchPages.push(page + i);
  const results = await mapLimit(batchPages, NET_CONCURRENCY, fetchOnePage);
  let hitEmpty = false;
  let hitCutoff = false;
  results.forEach((r) => {
  const rows = r.status === 'fulfilled' ? r.value : null;
  if (rows && rows.length) {
  // A page made entirely of already-seen drivers means GPRO wrapped around - end of market.
  if (pageIsAllSeen(rows)) { hitEmpty = true; return; }
  rememberPage(rows);
  collected.push(...rows);
  if (belowCutoff(rows)) hitCutoff = true;
  } else hitEmpty = true;
  });
  if (onProgress) onProgress(batchPages[batchPages.length - 1], collected.length);
  if (hitEmpty || hitCutoff) break;
  page += batchPages.length;
  }
  return collected;
  }

  // Accumulates market-list rows across page visits instead of letting each visit clobber the
  // previous one. GPRO's market list is paginated, so paging through the whole market must merge
  // each page into the stale cache by ID - otherwise the menu command (renderMarketOverview) could
  // only ever show the LAST page visited. Incoming rows win for a duplicate ID (fresh salary/
  // offers/retiring flags are the newest reading), but rows not present on the current page are
  // kept, not dropped. Added 2026-08-10.
  function mergeMarketRows(existing, incoming, idKey) {
  const byId = new Map();
  (existing || []).forEach((r) => { if (r && r[idKey] != null) byId.set(r[idKey], r); });
  (incoming || []).forEach((r) => { if (r && r[idKey] != null) byId.set(r[idKey], r); });
  return Array.from(byId.values());
  }

  function mkMarketTable(rows, idKey, targetOA) {
 let t = `<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:10px;">`;
 t += `<tr style="color:#60a5fa;font-weight:700;"><td style="padding:3px;">Name</td><td>Nat</td><td>OA</td><td>Age</td><td>Salary</td><td>Sign Fee</td><td>Offers</td><td>Value</td>${targetOA ? '<td>Match</td>' : ''}</tr>`;
 // Sort by OA descending for better visibility
 const sorted = [...rows].sort((a, b) => (parseFloat(b.OA) || 0) - (parseFloat(a.OA) || 0));
 sorted.forEach(r => {
 const oa = parseFloat(r.OA) || 0;
 const salaryM = parseGproCash(r.salary) / 1e6;
 const value = salaryM > 0 ? (oa / salaryM).toFixed(1) : '-';
 const nameCell = (idKey === 'driId' && r.driId)
 ? `<a href="DriverProfile.asp?ID=${r.driId}" style="color:#d1d5db;text-decoration:underline;">${esc(r.name)}</a>`
 : esc(r.name);
 // Auto-match against target OA range
 let matchCell = '';
 if (targetOA) {
 const inRange = oa >= targetOA.min && oa <= targetOA.max;
 const matchColor = inRange ? '#10b981' : oa < targetOA.min ? '#f59e0b' : '#ef4444';
 const matchLabel = inRange ? '✅' : oa < targetOA.min ? `-${targetOA.min - oa}` : `+${oa - targetOA.max}`;
 matchCell = `<td style="text-align:center;color:${matchColor};font-weight:600;font-size:9px;">${matchLabel}</td>`;
 }
 t += `<tr style="${targetOA && oa >= targetOA.min && oa <= targetOA.max ? 'background:rgba(16,185,129,0.08);' : ''}"><td style="padding:3px;color:#d1d5db;">${nameCell}${r.retiring === '1' || r.retiring === true ? ' 🕐' : ''}</td><td style="text-align:center;color:#9ca3af;">${r.natCode || '?'}</td><td style="text-align:center;color:#10b981;font-weight:700;">${r.OA}</td><td style="text-align:center;color:#9ca3af;">${r.age}</td><td style="text-align:center;color:#9ca3af;">${r.salary}</td><td style="text-align:center;color:#9ca3af;">${r.signFee}</td><td style="text-align:center;color:#9ca3af;">${r.offers}</td><td style="text-align:center;color:#60a5fa;">${value}</td>${matchCell}</tr>`;
 });
 t += `</table></div>`;
 return t;
 }

 // Extracts a numeric floor from a target string like '200+' -> 200, '150-200' -> 150,
 // '0-49' -> 0 (a no-op floor - always passes). Qualitative strings ('as high as affordable',
 // 'track-dependent') return null, meaning "no sourced numeric threshold to filter on".
 function parseMinFromTarget(targetStr) {
 if (typeof targetStr !== 'string') return null;
 const m = targetStr.match(/^(\d+)/);
 return m ? parseInt(m[1]) : null;
 }

 // Extracts a numeric ceiling from a target string like '0-49' -> 49, '150-200' -> 200,
 // '200' -> 200. For "keep low" attributes (aggressiveness, stamina - dir:'max' fields) the
 // meaningful sourced number is the UPPER bound of the range, not the lower one (which is usually
 // just 0 and would be a no-op). '200+' has no upper bound and returns null, same as qualitative
 // strings.
 function parseMaxFromTarget(targetStr) {
 if (typeof targetStr !== 'string') return null;
 const m = targetStr.match(/(\d+)\s*$/);
 return m ? parseInt(m[1]) : null;
 }

 // ============================================================
 // CUSTOM FILTER BAR (2026-08-11, explicit user request) - GPRO gates its own per-attribute
 // market filters (Con/Tal/Agr/Exp/TechI/Sta/Cha/Mot/Rep/Wei/Age/Min salary/Offers, visible on
 // AvailDrivers.asp/AvailTechDirectors.asp) behind Supporter status. This replicates the same
 // filtering client-side, for free, over whatever's currently loaded - no Supporter account
 // needed. `dir:'max'` fields (Age/Salary/Offers/Aggressiveness/Weight) are "lower is better,
 // keep below"; `dir:'min'` fields are "higher is better, keep above" - matches the direction
 // GPRO's own UI implies for each column and D.driverSelection's existing keep-low/keep-high
 // targets (e.g. aggressiveness '0-49').
 // ============================================================
 // oaMin/oaMax added 2026-08-12 - real gap found via user question: the sourced per-league OA
 // target (targetOA, e.g. Rookie 75-85) was ONLY ever used to color/label the preview table's Match
 // column, never actually applied as a filter - a driver at OA 60 or OA 150 went through the exact
 // same scan/filter path as one at OA 80. OA is already on every row (no scan needed), so this is a
 // free, meaningful narrowing field - unlike Age/Salary, which barely narrow a Rookie market.
 const BASE_FILTER_FIELDS = [
 { key: 'oaMin', label: 'OA min', dir: 'min', needsScan: false, get: (r) => parseFloat(r.OA) || null },
 { key: 'oaMax', label: 'OA max', dir: 'max', needsScan: false, get: (r) => parseFloat(r.OA) || null },
 { key: 'age', label: 'Age', dir: 'max', needsScan: false, get: (r) => parseInt(r.age) || null },
 { key: 'salary', label: 'Salary ($k)', dir: 'max', needsScan: false, scale: 1000, get: (r) => { const v = parseGproCash(r.salary); return v > 0 ? v : null; } },
 { key: 'offers', label: 'Offers', dir: 'max', needsScan: false, get: (r) => parseInt(r.offers) },
 ];
 const DRIVER_ATTR_FILTER_FIELDS = [
 { key: 'concentration', label: 'Con', dir: 'min', needsScan: true },
 { key: 'talent', label: 'Tal', dir: 'min', needsScan: true },
 { key: 'aggressiveness', label: 'Agr', dir: 'max', needsScan: true },
 { key: 'experience', label: 'Exp', dir: 'min', needsScan: true },
 { key: 'techInsight', label: 'Tech', dir: 'min', needsScan: true },
 { key: 'stamina', label: 'Sta', dir: 'min', needsScan: true },
 { key: 'charisma', label: 'Cha', dir: 'min', needsScan: true },
 { key: 'motivation', label: 'Mot', dir: 'min', needsScan: true },
 { key: 'reputation', label: 'Rep', dir: 'min', needsScan: true },
 { key: 'weight', label: 'Wei', dir: 'max', needsScan: true },
 ];
 const TD_ATTR_FILTER_FIELDS = [
 { key: 'leadership', label: 'Lead', dir: 'min', needsScan: true },
 { key: 'mechanics', label: 'Mech', dir: 'min', needsScan: true },
 { key: 'electronics', label: 'Elec', dir: 'min', needsScan: true },
 { key: 'aerodynamics', label: 'Aero', dir: 'min', needsScan: true },
 { key: 'pitCoord', label: 'PitCo', dir: 'min', needsScan: true },
 { key: 'motivation', label: 'Mot', dir: 'min', needsScan: true },
 ];
 function filterFieldsFor(idKey) {
 return BASE_FILTER_FIELDS.concat(idKey === 'driId' ? DRIVER_ATTR_FILTER_FIELDS : TD_ATTR_FILTER_FIELDS);
 }

 // Renders the filter bar's number inputs. Real bug fixed 2026-08-11: attribute fields used to be
 // disabled/unfillable until a SEPARATE "Scan Full Stats" button had already been clicked - "half
 // the filters can't even be filled out" was the exact complaint. Every field is now always
 // fillable; Apply Filters (see applyFilterBar below) scans automatically the first time it's
 // needed, so filling in e.g. a Concentration minimum and clicking Apply just works in one step
 // instead of requiring a separate scan-then-filter sequence.
 // `defaults` (added 2026-08-11, per explicit user request) pre-fills each field's starting value
 // from this league's sourced minimums (D.driverSelection[league].attributes / maxSalary / maxAge
 // etc, built by the caller) - but every input stays a plain editable <input>, so the user can
 // change or blank out any value before clicking Apply. This replaces the old behaviour where those
 // same sourced minimums were silently re-enforced as a fixed, non-editable backend gate (see
 // mkFullStatsTable).
 // OA quick-select band buttons (added 2026-08-12) removed again 2026-08-13 - explicit user
 // request: "we don't need this as I will put the numbers in the filters themselves." Fields
 // enlarged same day - "this is tiny, needs to be more user friendly": grid layout (3 fields/row
 // instead of a tiny wrapped flex row), bigger font/padding/tap targets, and each field's own
 // sourced-default value shown as a placeholder hint even when the input itself is left blank.
 // v6.46.1 (user 2026-12-04: "the amateur filter seems empty"): in future-league mode the sourced
 // targets are shown as grey PLACEHOLDERS instead of pre-filled values - the bar reads as populated
 // with the Amateur numbers (Con 180+, Exp 120+, Sta 85+...) but they don't gate until typed, so
 // the list can't collapse to zero just from opening the page.
 function mkFilterBar(sectionId, idKey, defaults, hints, note) {
 const fields = filterFieldsFor(idKey);
 const d = defaults || {};
 const hnt = hints || {};
 const inputs = fields.map((f) => {
 const dv = d[f.key];
 const valueAttr = (dv != null && isFinite(dv)) ? ` value="${dv}"` : '';
 const hintAttr = ` placeholder="${esc(hnt[f.key] != null ? String(hnt[f.key]) : 'any')}"`;
 return `<div style="display:flex;flex-direction:column;gap:3px;">
 <label style="font-size:11px;color:${PALETTE.text};font-weight:600;">${esc(f.label)} ${f.dir === 'max' ? '≤' : '≥'}</label>
 <input type="number" data-filter-field="${f.key}"${hintAttr}${valueAttr} style="width:100%;box-sizing:border-box;background:${PALETTE.bgCard};color:${PALETTE.text};border:1px solid ${PALETTE.border};border-radius:6px;padding:8px 10px;font-size:14px;">
 </div>`;
 }).join('');
 return `<div id="gpro-filterbar-${sectionId}" style="margin:6px 0;padding:10px;background:${PALETTE.bgCard};border:1px solid ${PALETTE.borderSoft};border-radius:8px;">
 <div style="font-size:10px;color:${PALETTE.textDim};margin-bottom:8px;">${note || 'Custom filters (replaces GPRO\'s Supporter-only market filters - free here). Pre-filled with this league\'s sourced minimums where known - change any value freely, or clear it to drop that constraint.'} Con/Tal/etc trigger a one-time profile scan automatically the first time you apply one.</div>
 <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(90px,1fr));gap:8px;">${inputs}</div>
 <button id="gpro-filterapply-${sectionId}" style="width:100%;margin-top:10px;background:${PALETTE.accent};color:#fff;border:none;padding:9px;border-radius:6px;cursor:pointer;font-size:12px;font-weight:600;">Apply Filters</button>
 <div id="gpro-filterstatus-${sectionId}" style="font-size:9px;color:${PALETTE.textDim};margin-top:4px;"></div>
 </div>`;
 }

 // v6.46.2 (user 2026-12-05: "current driver attached, but can I not get a better one?"): the market
 // advisor shows the manager's OWN driver against the chosen target league's sourced targets, so
 // "is a replacement worth it?" is answered by the concrete gaps (stamina/age) rather than the OA
 // number alone. Data comes from the last DriverProfile.asp visit (parseDriverProfileDOM, stale cache).
 function currentDriverVsTargetsHtml(sel, targetLeague) {
 const snap = getStaleData('/DriProfile');
 const d = snap && snap.data ? snap.data : null;
 if (!d || !sel || !sel.attributes) return '';
 const fdefs = filterFieldsFor('driId');
 const rows = [];
 Object.entries(sel.attributes).forEach(([key, info]) => {
 const v = d[key];
 if (typeof v !== 'number' || !info || !info.target) return;
 const fd = fdefs.find((f) => f.key === key);
 let pass = null, thr = null;
 if (fd) {
 thr = fd.dir === 'max' ? parseMaxFromTarget(info.target) : parseMinFromTarget(info.target);
 if (thr != null && thr > 0) pass = fd.dir === 'max' ? v <= thr : v >= thr;
 }
 rows.push({ key, label: fd ? fd.label : key, v, target: info.target, pass });
 });
 if (typeof d.age === 'number' && sel.maxAge) rows.push({ key: 'age', label: 'Age', v: d.age, target: '\u2264 ' + sel.maxAge, pass: d.age <= sel.maxAge });
 if (!rows.length) return '';
 const fails = rows.filter((r) => r.pass === false);
 const cap = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.leagues && GPRO_DATA.leagues[targetLeague]) ? GPRO_DATA.leagues[targetLeague].driverMaxOA : null;
 let t = '<table style="width:100%;border-collapse:collapse;font-size:10px;"><tr style="color:#60a5fa;font-weight:700;"><td>Attribute</td><td style="text-align:center;">Yours</td><td style="text-align:center;">' + esc(targetLeague) + ' target</td><td style="text-align:center;">Status</td></tr>';
 rows.forEach((r) => {
 const col = r.pass === true ? '#10b981' : r.pass === false ? '#ef4444' : '#6b7280';
 const lbl = r.pass === true ? '\u2713' : r.pass === false ? '\u2717' : '\u00b7';
 t += '<tr><td style="padding:2px;color:#d1d5db;">' + esc(r.label) + '</td><td style="text-align:center;color:#f9fafb;font-weight:700;">' + r.v + '</td><td style="text-align:center;color:#9ca3af;">' + esc(String(r.target)) + '</td><td style="text-align:center;color:' + col + ';font-weight:700;">' + lbl + '</td></tr>';
 });
 t += '</table>';
 const who = esc(d.driverName || 'Your driver') + (typeof d.overall === 'number' ? ' (OA ' + d.overall + ')' : '');
 t += '<div style="font-size:9px;color:' + (fails.length ? '#f59e0b' : '#10b981') + ';margin-top:4px;">' + (fails.length
 ? who + ' misses ' + fails.length + ' ' + esc(targetLeague) + ' target' + (fails.length !== 1 ? 's' : '') + ': ' + fails.map((f) => f.label + ' ' + f.v + ' \u2192 ' + f.target).join(', ') + '. A replacement only has to beat those gaps' + (cap ? ' - the ' + esc(targetLeague) + ' OA cap is ' + cap : '') + '. Training can close stamina/concentration/experience; age can\'t be trained.'
 : who + ' already meets every scored ' + esc(targetLeague) + ' target on file - a replacement would only add pace/age headroom.') + '</div>';
 return mkSection('Your current driver vs ' + esc(targetLeague) + ' targets', t);
 }

 // v6.47.2: per-driver outcome evidence. Fit predicts competitiveness from PRE-signing attributes;
 // this ledger records what each logged driver actually delivered (points/race, average finish/grid,
 // best) from race reports that carry the driver's name. Once there are >=3 races on >=2 different
 // drivers in the same league, the Now/Ceiling weights can be re-fitted against this evidence - until
 // then nothing is auto-fitted (one driver's races say nothing about the weights).
 const RACE_POINTS_TABLE = [10, 8, 6, 5, 4, 3, 2, 1];
 function driverOutcomeLedger() {
 const byName = new Map();
 getRaceLog().forEach((rec) => {
 if (!rec || !rec.driverName || typeof rec.finishPos !== 'number') return;
 const e = byName.get(rec.driverName) || { name: rec.driverName, races: 0, points: 0, finishSum: 0, gridSum: 0, gridN: 0, best: null };
 e.races++;
 e.points += RACE_POINTS_TABLE[rec.finishPos - 1] || 0;
 e.finishSum += rec.finishPos;
 if (typeof rec.startPos === 'number') { e.gridSum += rec.startPos; e.gridN++; }
 if (e.best == null || rec.finishPos < e.best) e.best = rec.finishPos;
 byName.set(rec.driverName, e);
 });
 return Array.from(byName.values()).map((e) => ({
 name: e.name, races: e.races, points: e.points, ptsPerRace: e.points / e.races,
 avgFinish: e.finishSum / e.races, avgGrid: e.gridN ? e.gridSum / e.gridN : null, best: e.best,
 })).sort((a, b) => b.races - a.races);
 }
 function driverOutcomeHtml(priorityEntries, league) {
 const rows = driverOutcomeLedger();
 if (!rows.length) return '';
 let t = '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:10px;"><tr style="color:#60a5fa;font-weight:700;"><td style="padding:3px;">Driver</td><td style="text-align:center;">Races</td><td style="text-align:center;">Pts/race</td><td style="text-align:center;">Avg finish</td><td style="text-align:center;">Avg grid</td><td style="text-align:center;">Best</td></tr>';
 rows.forEach((r) => {
 t += '<tr><td style="padding:3px;color:#d1d5db;">' + esc(r.name) + '</td><td style="text-align:center;color:#9ca3af;">' + r.races + '</td><td style="text-align:center;color:#f9fafb;font-weight:700;">' + r.ptsPerRace.toFixed(1) + '</td><td style="text-align:center;color:#9ca3af;">P' + r.avgFinish.toFixed(1) + '</td><td style="text-align:center;color:#9ca3af;">' + (r.avgGrid != null ? 'P' + r.avgGrid.toFixed(1) : '—') + '</td><td style="text-align:center;color:#9ca3af;">P' + r.best + '</td></tr>';
 });
 t += '</table></div>';
 // Current driver: predicted Now vs observed points/race (the calibration signal).
 const snap = getStaleData('/DriProfile');
 const d = snap && snap.data ? snap.data : null;
 if (d && d.driverName && priorityEntries && league && typeof recruitmentScores === 'function') {
 const row = rows.find((r) => r.name === d.driverName);
 if (row) {
 const sc = recruitmentScores({ age: d.age, salary: '', fullStats: { concentration: d.concentration, talent: d.talent, aggressiveness: d.aggressiveness, experience: d.experience, techInsight: d.techInsight, stamina: d.stamina, charisma: d.charisma, motivation: d.motivation, weight: d.weight } }, priorityEntries, league, 'driId');
 if (sc) {
 t += '<div style="font-size:9px;color:#9ca3af;margin-top:4px;">Current driver: <b>Now ' + sc.now + '</b> (predicted from his attributes) vs <b>' + row.ptsPerRace.toFixed(1) + ' pts/race</b> observed over ' + row.races + ' race' + (row.races !== 1 ? 's' : '') + ' - that comparison is what re-fits the weights once more drivers have raced.</div>';
 }
 }
 }
 t += '<div style="font-size:9px;color:#6b7280;margin-top:4px;">Built from race reports that carry the driver name (from the race-analysis attributes row). Nothing is auto-fitted yet: at least 3 races on 2 different drivers are needed before the Now/Ceiling weights can be challenged by evidence.</div>';
 return mkSection('Driver outcome log', t);
 }

 // Pure filter: keeps rows passing every field the user actually entered a value for. Fields
 // needing a scan are skipped entirely for rows with no fullStats yet (rather than treating
 // "unknown" as a fail, which would silently hide every un-scanned candidate).
 function applyCustomFilters(rows, idKey, values) {
 const fields = filterFieldsFor(idKey);
 return rows.filter((r) => fields.every((f) => {
 const raw = values[f.key];
 if (raw === undefined || raw === null || raw === '') return true;
 const threshold = parseFloat(raw) * (f.scale || 1);
 if (isNaN(threshold)) return true;
 const actual = f.get ? f.get(r) : (r.fullStats ? r.fullStats[f.key] : null);
 if (actual === null || actual === undefined || isNaN(actual)) return true; // unknown -> don't exclude
 return f.dir === 'max' ? actual <= threshold : actual >= threshold;
 }));
 }

 // v6.47.9 (user 2026-12-22): the zero-result fallback used to sort the closest rows by OA, which
 // ignored the league's priority stats (live screenshot: all rows 7/8 pass, ranked by OA, Fit 40-49
 // mixed). Now: pass-count first ("closest"), then the same Fit model the ranked table uses (Now =
 // priority-weighted current skills, Ceiling = talent + youth, Cost = salary), each row names the
 // filters it misses, an upgrade count vs the current driver sits above the table, and the switch
 // cost (compensation + offer) is spelled out.
 // v6.47.11 (user 2026-12-24: "so how is Peter Kennedy better? he's 5/8 stats right?"): the filter
 // bar is the user's REQUIREMENTS, so "closest" = most filters passed comes FIRST; Fit only breaks
 // ties inside the same pass count (then OA). A 5/8 candidate must never outrank a 7/8 one just
 // because the weighted Fit likes his numbers. v6.47.10's Fit-first sort put a 5/8 driver at the
 // top as "best". With a current driver (curFit number) the pool is still upgrades only
 // (Fit >= curFit + 2); the header's "best" is upgraded[0] under this same order, so it is always
 // row 1 of the table.
 // v6.48.5 (user 2026-12-26): the zero-result upgrades list shows only the TOP 5 (was 12) - "should
 // be like 5, I won't be bidding for all of them". Order stays most filters passed first, then Fit.
 const ZERO_RESULT_LIMIT = 5;
 function pickZeroResultRows(scored, curFit, limit) {
 const list = scored.slice();
 const cmp = (a, b) => (b.n - a.n) || (b.fit - a.fit) || ((parseFloat(b.r.OA) || 0) - (parseFloat(a.r.OA) || 0));
 const pool = curFit != null ? list.filter((x) => x.sc && (x.fit - curFit) >= 2) : list;
 return pool.sort(cmp).slice(0, limit);
 }

 function zeroResultHtml(rows, idKey, values, priorityEntries, league) {
 const fields = filterFieldsFor(idKey);
 const active = fields.filter((f) => values[f.key] !== undefined && values[f.key] !== '');
 const passField = (r, f) => {
 const threshold = parseFloat(values[f.key]) * (f.scale || 1);
 if (isNaN(threshold)) return true;
 const actual = f.get ? f.get(r) : (r.fullStats ? r.fullStats[f.key] : null);
 if (actual === null || actual === undefined || isNaN(actual)) return true;
 return f.dir === 'max' ? actual <= threshold : actual >= threshold;
 };
 const cur = idKey === 'driId' ? currentDriverScores(priorityEntries, league) : null;
 const scored = rows.map((r) => {
 const sc = (typeof recruitmentScores === 'function' && priorityEntries && league) ? recruitmentScores(r, priorityEntries, league, idKey) : null;
 return { r, sc, fit: sc ? sc.fit : -1, n: active.filter((f) => passField(r, f)).length };
 });
 const aloneCounts = active.map((f) => ({ f, alone: rows.filter((r) => passField(r, f)).length }));
 const tightest = aloneCounts.filter((x) => x.alone < rows.length).sort((a, b) => a.alone - b.alone)[0];
 let t = mkRec(`No candidate passes all ${active.length} active filter${active.length !== 1 ? 's' : ''}.` + (tightest ? ` Tightest: ${esc(tightest.f.label)} ${tightest.f.dir === 'max' ? '≤' : '≥'} ${esc(String(values[tightest.f.key]))} (${tightest.alone}/${rows.length} pass alone).` : '') + ' The breakdown below shows each constraint — clear or relax one value and press Apply again.', 'warn');
 t += `<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:10px;"><tr style="color:#60a5fa;font-weight:700;"><td style="padding:3px;">Filter</td><td style="text-align:center;">Passes alone</td></tr>`;
 aloneCounts.forEach(({ f, alone }) => {
 t += `<tr><td style="padding:3px;color:#d1d5db;">${esc(f.label)} ${f.dir === 'max' ? '≤' : '≥'} ${esc(String(values[f.key]))}</td><td style="text-align:center;color:${alone ? '#9ca3af' : '#ef4444'};">${alone} / ${rows.length}</td></tr>`;
 });
 t += `</table></div>`;
 // v6.47.10 (user 2026-12-24): with a current driver ONLY upgrades are listed, ranked by Fit first —
 // the previous version named the overall best upgrade in the header (e.g. +20 Fit) while showing
 // the top 12 by filters-passed, so the named driver was not even in the list, and non-upgrades
 // (+1 / 0 / -7) appeared. The header's "best" is now the first row of the table below.
 const upgrades = cur ? pickZeroResultRows(scored, cur.fit, scored.length) : null;
 const closest = pickZeroResultRows(scored, cur ? cur.fit : null, ZERO_RESULT_LIMIT);
 if (cur) {
 const best = upgrades[0];
 const comp = (cur.racesLeft != null && cur.racesLeft > 0 && cur.salary) ? Math.round(cur.salary * cur.racesLeft / 2) : null;
 t += `<div style="font-size:10px;margin:8px 0 2px;">` + (upgrades.length
 ? `<span style="color:#10b981;font-weight:700;">${upgrades.length} upgrade${upgrades.length !== 1 ? 's' : ''} on your current driver</span> (${esc(cur.name)}, Fit ${cur.fit}): best ${esc(best.r.name)} at +${best.fit - cur.fit} Fit (${best.n}/${active.length} filters)` + (comp != null ? ` — switching costs ~$${comp.toLocaleString()} compensation (half salary × ${cur.racesLeft} race${cur.racesLeft !== 1 ? 's' : ''} left) + the $500K offer` : '')
 : `No scanned candidate beats your current driver (${esc(cur.name)}, Fit ${cur.fit}) by 2+ Fit — relax a filter or look again later.`) + `</div>`;
 }
 if (closest.length) {
 const attrKeys = idKey === 'driId'
 ? ['concentration', 'talent', 'experience', 'stamina', 'aggressiveness', 'motivation', 'techInsight']
 : ['leadership', 'mechanics', 'electronics', 'aerodynamics', 'pitCoord', 'motivation'];
 t += `<div style="font-size:10px;color:#f59e0b;font-weight:600;margin:8px 0 2px;">` + (cur ? `Upgrades on ${esc(cur.name)} — most filters passed first, then Fit (top ${closest.length} of ${upgrades.length} upgrade${upgrades.length !== 1 ? 's' : ''}, ${rows.length} scanned)` : `Closest matches — most filters passed, then your priority Fit (top ${closest.length} of ${rows.length})`) + `</div>`;
 let tab = '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:10px;">';
 tab += '<tr style="color:#60a5fa;font-weight:700;"><td>Name</td><td>OA</td><td>Age</td><td>Salary</td><td>Fit</td>' + (cur ? '<td title="Fit difference vs your current driver">vs yours</td>' : '') + '<td>Filters</td>' + attrKeys.map((k) => `<td>${k.slice(0, 3)}</td>`).join('') + '</tr>';
 closest.forEach(({ r, n, sc, fit }) => {
 const nameCell = (idKey === 'driId' && r.driId) ? `<a href="DriverProfile.asp?ID=${r.driId}" style="color:#d1d5db;text-decoration:underline;">${esc(r.name)}</a>` : esc(r.name);
 const attrCells = attrKeys.map((k) => {
 const f = fields.find((x) => x.key === k);
 const v = r.fullStats ? r.fullStats[k] : null;
 if (v == null || !f || values[k] === undefined || values[k] === '') return `<td style="text-align:center;color:#6b7280;">${v != null ? v : '—'}</td>`;
 const ok = passField(r, f);
 return `<td style="text-align:center;color:${ok ? '#10b981' : '#ef4444'};">${v}</td>`;
 }).join('');
 const missed = active.filter((f) => !passField(r, f)).map((f) => f.label);
 const fCell = `<td style="text-align:center;color:#f9fafb;">${n}/${active.length}${missed.length ? `<div style="font-size:8px;color:#ef4444;">misses ${esc(missed.join(', '))}</div>` : ''}</td>`;
 const scColor = sc == null ? '#6b7280' : sc.fit >= 55 ? '#10b981' : sc.fit >= 35 ? '#f59e0b' : '#ef4444';
 const compTxt = sc ? `now ${sc.now} · ceil ${sc.ceiling}` : '';
 let dCell = '';
 if (cur) {
 const cmp = (sc && typeof compareCandidateToCurrent === 'function') ? compareCandidateToCurrent(sc, cur) : null;
 const d = cmp ? cmp.dFit : null;
 const col = d == null ? '#6b7280' : d >= 2 ? '#10b981' : d <= -2 ? '#ef4444' : '#9ca3af';
 dCell = `<td style="text-align:center;color:${col};font-weight:700;font-size:9px;">${d == null ? '—' : (d >= 0 ? '▲ +' : '▼ ') + d}${cmp && cmp.notes.length ? `<div style="font-size:8px;color:#6b7280;font-weight:400;">${esc(cmp.notes.slice(0, 2).join(', '))}</div>` : ''}</td>`;
 }
 tab += `<tr><td style="color:#d1d5db;">${nameCell}</td><td style="text-align:center;color:#10b981;font-weight:700;">${r.OA}</td><td style="text-align:center;color:#9ca3af;">${r.age}</td><td style="text-align:center;color:#9ca3af;">${r.salary || '—'}</td><td style="text-align:center;color:${scColor};font-weight:700;">${sc == null ? '—' : sc.fit}${compTxt ? `<div style="font-size:8px;color:#6b7280;">${compTxt}</div>` : ''}</td>${dCell}${fCell}${attrCells}</tr>`;
 });
 tab += '</table></div>';
 t += tab;
 t += `<div style="font-size:9px;color:#6b7280;margin-top:4px;">Green = clears that filter, red = misses it, grey = no value entered (not a constraint). With a current driver only upgrades (≥ +2 Fit) are listed; either way rows rank by filters passed first (your requirements), then Fit within the same pass count. Fit = 0.5·Now + 0.3·Ceiling + 0.2·Cost (Now = league priority weights over Con/Exp/Sta/Mot/Agr; Ceiling = talent + youth; Cost = salary vs league guidance). "vs yours" compares with your current driver. Attribute columns fill in only for scanned profiles.</div>`;
 t += `<button id="gpro-zero-relax" style="width:100%;margin-top:8px;background:#374151;color:#d1d5db;border:none;padding:7px;border-radius:6px;cursor:pointer;font-size:11px;font-weight:600;">Show the best-ranked candidates anyway (clear the attribute minimums)</button>`;
 if (tightest) t += `<button id="gpro-zero-relax-tightest" data-key="${esc(tightest.f.key)}" style="width:100%;margin-top:6px;background:#1f2937;color:#e5e7eb;border:1px solid #374151;padding:7px;border-radius:6px;cursor:pointer;font-size:11px;font-weight:600;">Clear the tightest filter (${esc(tightest.f.label)} ${tightest.f.dir === 'max' ? '≤' : '≥'} ${esc(String(values[tightest.f.key]))}) and re-apply</button>`;
 }
 return t;
 }

 // Real bug fixed 2026-07-27: GPRO's own default market page is ALREADY sorted descending and
 // capped near the league's max OA ("A request with no query parameters will return... descending
 // order, with an OA range which upper limit is the maximum OA of the Token's account league" -
 // gpro-public-api.yml), so an OA-range filter alone barely narrows anything - almost every listed
 // row is already near the top of the allowed range by construction. Per user request, minimum
 // filtering now happens on REAL scraped attributes (concentration/talent/etc for drivers,
 // leadership/etc for TDs) instead, via the numeric floors in D.driverSelection[league].attributes/
 // D.tdSelection[league].skills where a numeric target exists (see parseMinFromTarget). The OA
 // range and cash balance are still shown as context but no longer gate what's shown - they're not
 // the real bottleneck once actual attributes are available.
 function mkShortlistSection(rows, idKey, targetOA, cash, league, cfgLabel, sectionId, priorityEntries) {
 if (!rows.length) return '';
 if (!targetOA) {
 return mkMarketTable(rows, idKey, targetOA) +
 `<div style="font-size:9px;color:#f59e0b;margin-top:4px;">No ${cfgLabel} guidance calibrated yet for ${league || 'your'} league - showing the full unfiltered list.</div>`;
 }
  // Politeness cap on real page fetches per scan - not an API budget concern, but still real
  // traffic against gpro.net, so bounded regardless of how many rows the market lists. Sort by OA
  // desc BEFORE capping so accumulation never pushes the best candidates out of scan range - GPRO
  // lists pages OA-descending, but merged rows arrive in page-visit order, which can interleave.
  const sortedByOA = [...rows].sort((a, b) => (parseFloat(b.OA) || 0) - (parseFloat(a.OA) || 0));
  const capped = sortedByOA.slice(0, MARKET_SCAN_MAX);
  // Direction-aware sourced defaults (fixed 2026-08-11): 'min' fields (concentration, talent, exp,
  // techInsight...) read the LOWER bound of the target range ('90-150' -> 90); "keep low" fields
  // (aggressiveness, stamina - dir:'max') read the UPPER bound instead ('0-49' -> 49), since their
  // lower bound is always a meaningless 0. Reading every field the same way (as the old code did)
  // silently dropped aggressiveness/stamina from the filter bar entirely, since their 0-floor got
  // filtered out as a no-op. Charisma/motivation ('0-250', dir:'min') correctly stay unfilled -
  // that range spans the whole attribute scale, i.e. genuinely no constraint.
  const attrFieldDefs = filterFieldsFor(idKey);
  const floors = (priorityEntries || []).map(([key, info]) => {
  const fieldDef = attrFieldDefs.find(f => f.key === key);
  if (!fieldDef) return null;
  const val = fieldDef.dir === 'max' ? parseMaxFromTarget(info.target) : parseMinFromTarget(info.target);
  return (val != null && val > 0) ? [key, info.priority, val, fieldDef.dir] : null;
  }).filter(Boolean);
  const oaNote = `OA ${targetOA.min}-${targetOA.max}`;
  const floorNote = floors.length
  ? `Filter bar below is pre-filled with this league's sourced targets (${oaNote}, ${floors.map(([k, , m, dir]) => `${k} ${dir === 'max' ? '≤' : '≥'} ${m}`).join(', ')}) - edit any value freely, or clear it to drop that constraint.`
  : `Filter bar below is pre-filled with this league's sourced OA range (${oaNote}) - no numeric attribute targets sourced for ${cfgLabel} at ${league} league yet, so those start empty and results rank by Match Score once you scan.`;
 let h = `<div style="font-size:9px;color:#9ca3af;margin-bottom:2px;">Target OA ${targetOA.min}-${targetOA.max} for ${league}${cash != null ? `, cash on hand $${cash.toLocaleString()}` : ' (cash balance unknown - visit UpdateCar.asp once to see it here)'}</div>`;
 // League salary/age guidance (from D.driverSelection/tdSelection) - flags rows the manager
 // likely can't sustain, matching competitor tools' salary/age filters without needing supporters.
 const selCaps = (cfgLabel === 'driver' && (typeof GPRO_DATA !== 'undefined') && GPRO_DATA.driverSelection && GPRO_DATA.driverSelection[league]);
 const capMaxSalary = selCaps ? selCaps.maxSalary : null;
 const capMaxAge = selCaps ? selCaps.maxAge : null;
 if (cfgLabel === 'driver' && (capMaxSalary || capMaxAge)) {
  const overSal = capMaxSalary ? rows.filter(r => parseGproCash(r.salary) > capMaxSalary).length : 0;
  const overAge = capMaxAge ? rows.filter(r => (parseInt(r.age) || 0) > capMaxAge).length : 0;
  let capNotes = ['Per-league guidance:'];
  if (capMaxSalary) capNotes.push(`salary ≤ $${(capMaxSalary/1e6).toFixed(1)}M (${overSal} over)`);
  if (capMaxAge) capNotes.push(`age ≤ ${capMaxAge} (${overAge} over)`);
  h += `<div style="font-size:9px;color:#9ca3af;margin-bottom:2px;">${capNotes.join(' • ')}</div>`;
 }
 // OA cap validation (from gpro-pitwall) - flag drivers above this league's max OA,
 // which GPRO will not let you sign, so they're interesting to look at but unusable.
 // The cap is the league the manager signs in NOW (marketSigningLeague), even when the targets
 // are for the league they're heading to.
 const capLeague = marketSigningLeague || league;
 const leagueCap = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.leagues && GPRO_DATA.leagues[capLeague]) ? GPRO_DATA.leagues[capLeague].driverMaxOA : null;
 if (cfgLabel === 'driver' && leagueCap && leagueCap < 999) {
 const overCap = rows.filter(r => (parseFloat(r.OA) || 0) > leagueCap);
 if (overCap.length) {
  h += `<div style="font-size:9px;color:#ef4444;margin-bottom:4px;">⚠️ ${overCap.length} listed above ${capLeague}'s driver OA cap (${leagueCap}) - GPRO won't let you sign these, so they're look-don't-touch.</div>`;
 }
 }
 // Filter bar defaults: sourced OA target range + attribute floors (Rookie/Amateur drivers today
 // - see gpro-data.js), plus salary/age caps for drivers. All pre-filled but user-editable - see
 // mkFilterBar. Per-league guidance note above already explains these to the user in prose.
 // oaMin/oaMax added 2026-08-12 (real gap found via user question - targetOA was previously only
 // used to color the preview table, never actually applied as a filter or narrowed the scan).
 // v6.46.0 (user 2026-12-04: "I'm looking for an amateur driver and no drivers fit the filter?"):
 // the target league's OA band can start ABOVE what the current league lets this manager sign
 // (Amateur 90-110 while still in Rookie, whose cap is 85). GPRO only lists/lets you sign within
 // your own cap, so that default combination matched nothing at all. Clamp the search band to the
 // signing cap - falling back to the signing league's own sourced band when the whole target band
 // is above it - and say so in the panel. The TARGET league's attribute floors still apply.
 let oaBandMin = targetOA.min, oaBandMax = targetOA.max, bandClampNote = '';
 if (cfgLabel === 'driver' && leagueCap && leagueCap < 999 && leagueCap < targetOA.max) {
 const sigSel = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.driverSelection) ? GPRO_DATA.driverSelection[capLeague] : null;
 oaBandMax = leagueCap;
 if (targetOA.min > leagueCap) {
 oaBandMin = (sigSel && sigSel.targetOA) ? Math.min(sigSel.targetOA.min, leagueCap) : Math.max(0, leagueCap - 10);
 bandClampNote = `Searching only what ${capLeague} can sign NOW: OA ≤ ${leagueCap}. The ${league} band (${targetOA.min}-${targetOA.max}) can't be signed until you are promoted, so the bar starts at ${capLeague}'s own ${oaBandMin}-${oaBandMax} band — the ${league} attribute targets below still apply.`;
 }
 }
 const filterDefaults = { oaMin: oaBandMin, oaMax: oaBandMax };
 // Choosing for a FUTURE league (Amateur targets while still signing in Rookie): the target league's
 // numeric floors are pre-filled as VALUES, per explicit user request 2026-12-12 ("I need the filter
 // to have the numbers per league to be there - I had to put the numbers in"). They gate when
 // applied; since the current league's OA cap can make them unreachable, a zero result is handled by
 // the closest-matches table + "show best-ranked anyway" button instead of a silent empty list.
 const futureLeague = cfgLabel === 'driver' && !!marketSigningLeague && marketSigningLeague !== league;
 floors.forEach(([k, , m]) => { filterDefaults[k] = m; });
 if (cfgLabel === 'driver' && capMaxAge) filterDefaults.age = capMaxAge;
 // Salary default removed 2026-08-13 (explicit user request) - field still exists and works,
 // just starts blank/"any" instead of pre-filled from the league's sourced maxSalary cap.
 // Concentration default added 2026-08-13 (explicit user request: "add 200 to concentration").
 // NOT a sourced floor - concentration has no trustworthy numeric target (the old 200 was found
 // empirically unreachable for most of the market, see the "no trustworthy numeric floor" note
 // elsewhere) - this is a manually-requested starting value, same editable/clearable field as
 // everything else.
  // 2026-11-05: an experienced manager's guidance (via the user) put the bar at 180+, so the
  // default follows the league entry's own floor when it has one (the future-league pre-fill now
  // supplies it too). Only leagues with no concentration target get this manual fallback.
  if (cfgLabel === 'driver' && !futureLeague && filterDefaults.concentration == null) filterDefaults.concentration = 200;
  // Talent default added 2026-08-14 (explicit user request: "driver talent needs to be at least a
  // 100 - so going forward add that to the driver market filter"). Same class as the concentration
  // default above - talent has no trustworthy numeric floor from the league sources (see the
  // "no trustworthy numeric target" concentration note), so this is a manually-requested starting
  // value, same editable/clearable field as everything else.
  if (cfgLabel === 'driver' && filterDefaults.talent == null) filterDefaults.talent = 100;
 h += `<div style="font-size:9px;color:#9ca3af;margin-bottom:6px;">${floorNote}</div>`;
 if (bandClampNote) h += `<div style="font-size:9px;color:${VERDICT.warn};margin-bottom:6px;">${bandClampNote}</div>`;
 if (futureLeague) h += `<div style="font-size:9px;color:${VERDICT.info};margin-bottom:6px;">Choosing for ${esc(league)} while signing in ${esc(marketSigningLeague)}: the bar starts with the ${esc(league)} targets (editable — clear any field to drop that constraint). A driver you can sign in ${esc(marketSigningLeague)} may not meet them all; if none pass, the panel shows the closest matches and which constraint each one misses, and the "show best-ranked anyway" button clears the attribute minimums.</div>`;
 h += mkFilterBar(sectionId, idKey, filterDefaults, null, futureLeague
 ? `Filters pre-filled with the ${esc(league)} targets. Field values gate when you apply — lower or clear one and press Apply to widen the search.`
 : null);
 h += `<div id="gpro-shortlist-${sectionId}">${mkMarketTable(capped, idKey, targetOA)}</div>`;
 // Scanning is now narrowed by the CHEAP (no-scan) filter bar fields - OA range/Age/Salary/Offers -
 // BEFORE any profile page gets fetched (see cheapFilteredRows), so a huge market becomes scannable
 // without fetching thousands of pages. Preview the count using today's pre-filled defaults so the
 // button is honest about roughly how many profile fetches it's about to do.
 // `rows` here is only page 1 + stale cache (a partial view - see ensureFullMarketFetched), so this
 // preview count is a rough estimate from that partial set, not the real market. Clicking the
 // button fetches the rest of the market first (bounded by the OA-min filter above), THEN scans.
 const cheapPreview = applyCustomFilters(rows, idKey, { oaMin: filterDefaults.oaMin, oaMax: filterDefaults.oaMax, age: filterDefaults.age, salary: filterDefaults.salary });
 h += `<button id="gpro-scan-${sectionId}" data-section="${sectionId}" style="width:100%;margin-top:6px;background:#374151;color:#d1d5db;border:none;padding:6px;border-radius:6px;cursor:pointer;font-size:11px;font-weight:600;">🔍 Scan Full Stats & Filter (set OA/Age/Salary above first - clicking fetches the matching part of the market, then scans each candidate's profile page; ~${cheapPreview.length} of ${rows.length} cached rows match today's filters)</button>`;
 h += `<div id="gpro-scan-status-${sectionId}" style="font-size:9px;color:#6b7280;margin-top:4px;"></div>`;
 return h;
 }

 // Fetches ONE candidate's full profile page (real HTTP page load, never /backend/api/v2 - doesn't
 // touch the API budget) and parses their real attributes. Cached indefinitely per candidate ID
 // (same "event data doesn't decay by time" reasoning as the rest of this project - a driver's
 // concentration doesn't change by waiting, only by training) under a scout-specific endpoint key
 // so it never collides with the account's own cached '/DriProfile'/'/TDProfile'.
 async function fetchCandidateFullStats(kind, id, profileHref) {
 const endpoint = kind === 'driver' ? `/DriProfileScout/${id}` : `/TDProfileScout/${id}`;
 const cached = getStaleData(endpoint);
 if (cached) return cached.data;
 try {
 const path = kind === 'driver' ? `DriverProfile.asp?ID=${id}` : profileHref;
 if (!path) return null;
 const html = await fetchPageHTML(path);
 const doc = new DOMParser().parseFromString(html, 'text/html');
 const stats = kind === 'driver' ? parseDriverProfileDOM(doc) : parseTdProfileDOM(doc);
 if (stats) setStaleData(endpoint, stats);
 return stats;
 } catch (e) { logError(`full-stat fetch failed for ${kind} ${id}:`, e.message); return null; }
 }

  // `rows` is expected to already be narrowed by the cheap filter-bar fields (see
  // cheapFilteredRows) - MARKET_FULL_SCAN_MAX here is only a hard backstop for whatever's left
  // after that, sorted by OA-desc so any truncation keeps the strongest candidates. Returns
  // `truncated: true` on the result so the caller can tell the user honestly if not everyone got
  // scanned, instead of silently dropping candidates.
  // `onProgress(done, total)` (optional) fires after each candidate completes - scanning several
  // thousand profile pages takes real minutes, and a static status message left no way to tell that
  // apart from being stuck (same reasoning as fetchRemainingMarketPages's onProgress).
  async function scanCandidatesFullStats(rows, idKey, onProgress) {
  const kind = idKey === 'driId' ? 'driver' : 'td';
  const sorted = [...rows].sort((a, b) => (parseFloat(b.OA) || 0) - (parseFloat(a.OA) || 0));
  const capped = sorted.slice(0, MARKET_FULL_SCAN_MAX);
  let done = 0, cacheHits = 0;
  const results = await mapLimit(capped, NET_CONCURRENCY, async (r) => {
  // v6.47.6: a cached profile returns instantly (the scout cache never expires - attributes only
  // change by training). Counting hits lets the status line be honest about a fast scan.
  if (getStaleData(kind === 'driver' ? `/DriProfileScout/${r[idKey]}` : `/TDProfileScout/${r[idKey]}`)) cacheHits++;
  const stats = await fetchCandidateFullStats(kind, r[idKey], r.profileHref);
  done++;
  if (onProgress) onProgress(done, capped.length);
  return stats;
  });
  const scanned = capped.map((r, i) => Object.assign({}, r, { fullStats: results[i].status === 'fulfilled' ? results[i].value : null }));
  scanned.truncatedFrom = sorted.length > capped.length ? sorted.length : null;
  scanned.cacheHits = cacheHits;
  return scanned;
  }

  // Match Score (v6.47.0 rewrite, user 2026-12-12: "is this fit correct? all 0 except Jens?").
  // The old version subtracted flat penalties (missed targets -8 each, talent up to -45, age -2/yr,
  // salary up to -20) from a weighted attribute base that typically sits around 30-40, so on a real
  // market almost every candidate collapsed to 0 and the column stopped ranking anything.
  // Three transparent components instead (own heuristic, disclosed in the UI):
  //   Now     - competitiveness today from the league's own priority weights over the CURRENT
  //             (trainable) skills: concentration, experience, stamina, motivation, aggressiveness.
  //             Talent is excluded here - it is a ceiling, not current pace. This is the "don't get
  //             demoted" axis.
  //   Ceiling - talent (untrainable, raw speed) 65% + youth runway 35% (skills decline from 35;
  //             youth = (40 - age) / 22 clamped, so 18 -> 1 and 40 -> 0).
  //   Cost    - salary against the league's sourced maxSalary: 100 when free, 50 at the cap, 0 at
  //             twice the cap. Unknown salary is neutral (50).
  //   Fit     - a weighted blend of the three (rounded). Default weights 0.5/0.3/0.2 (staying up
  //             first, ceiling second, budget third); Settings -> "Driver market priority" shifts them
  //             to win-now (0.7/0.15/0.15) or build-future (0.25/0.55/0.2) - the user's own either/or
  //             framing (2026-12-12). Relative ranking only, not a verified GPRO formula.
  function recruitmentScores(row, priorityEntries, league, idKey) {
  if (!row || !priorityEntries || !priorityEntries.length) return null;
  const stats = row.fullStats;
  if (!stats) return null;
  const attrFieldDefs = filterFieldsFor(idKey || 'driId');
  const maxP = Math.max(...priorityEntries.map(([, info]) => info.priority));
  // --- Now: weighted current skills; prefer:'any' attributes and talent are excluded from pace ---
  const nowEntries = priorityEntries.filter(([key, info]) => info.prefer !== 'any' && key !== 'talent');
  let nowWeight = 0, nowHit = 0;
  nowEntries.forEach(([key, info]) => {
  const v = stats[key];
  if (typeof v !== 'number') return;
  const fieldDef = attrFieldDefs.find((f) => f.key === key);
  const frac = Math.min(1, Math.max(0, v / 250));
  // Direction: aggressiveness (and any prefer:'low' attribute) is better low - high values mean
  // more tyre/part wear and incidents. Same direction the filter bar uses.
  const keepLow = info.prefer ? info.prefer === 'low' : !!(fieldDef && fieldDef.dir === 'max');
  const w = maxP - info.priority + 1;
  nowHit += (keepLow ? 1 - frac : frac) * w;
  nowWeight += w;
  });
  let now = nowWeight > 0 ? (nowHit / nowWeight) * 100 : 50;
  // Heavier drivers wear tyres/car faster (pitwall -0.5/kg over 78 ideal) - small Now adjustment.
  const weight = parseInt(stats.weight) || 0;
  if (weight > 78) now -= (weight - 78) * 0.5;
  now = Math.max(0, Math.min(100, now));
  // --- Ceiling: talent (untrainable) + youth runway ---
  const talent = typeof stats.talent === 'number' ? stats.talent : null;
  const age = parseInt(row.age) || 0;
  const youth = age > 0 ? Math.min(1, Math.max(0, (40 - age) / 22)) : 0.5;
  const ceiling = 100 * (0.65 * (talent != null ? Math.min(1, Math.max(0, talent / 250)) : 0.4) + 0.35 * youth);
  // --- Cost: salary vs the league's sourced ceiling ---
  const leagueSel = (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.driverSelection && GPRO_DATA.driverSelection[league]) || null;
  const maxSalary = leagueSel ? leagueSel.maxSalary : null;
  const salary = typeof row.salary === 'string' ? parseGproCash(row.salary) : 0;
  const cost = (maxSalary && salary > 0) ? 100 * Math.min(1, Math.max(0, 1 - salary / (2 * maxSalary))) : 50;
  // Priority mode (Settings) - weights are [Now, Ceiling, Cost]; own heuristic, disclosed in the UI.
  const MODE_WEIGHTS = { balanced: [0.5, 0.3, 0.2], now: [0.7, 0.15, 0.15], future: [0.25, 0.55, 0.2] };
  let mode = 'balanced';
  try { if (typeof GM_getValue === 'function') mode = GM_getValue('gpro_market_score_mode', 'balanced') || 'balanced'; } catch (e) { mode = 'balanced'; }
  const w = MODE_WEIGHTS[mode] || MODE_WEIGHTS.balanced;
  const fit = Math.round(w[0] * now + w[1] * ceiling + w[2] * cost);
  return { now: Math.round(now), ceiling: Math.round(ceiling), cost: Math.round(cost), fit: Math.max(0, Math.min(100, fit)), mode: MODE_WEIGHTS[mode] ? mode : 'balanced' };
  }
 // Computes 0-100 weighted ratings from a driver's real attributes so the market
 // advisor can compare candidates on race/qualifying/tyre-management merit,
 // not just raw OA. Heuristic from GPRO attribute semantics, clearly flagged.
 // GPRO attributes run 0-250; we normalise by ATTRIBUTE_SCALE (2.5) to 0-100.
 function calcDriverPerformanceScores(stats) {
 if (!stats) return null;
 const attrs = ['concentration','talent','aggressiveness','experience','techInsight','stamina','charisma','motivation'];
 const n = {};
 attrs.forEach(k => n[k] = Math.max(0, Math.min(100, (parseInt(stats[k]) || 0) / 2.5)));
 const c = n.concentration, t = n.talent, a = n.aggressiveness, e = n.experience, te = n.techInsight;
 const scores = {
 dry:   0.40*c + 0.25*t + 0.25*e + 0.10*te,
 wet:   0.20*c + 0.45*t + 0.25*e + 0.10*te,
 quali: 0.30*c + 0.35*t + 0.20*e + 0.15*te,
 race:  0.35*c + 0.25*t + 0.20*e + 0.20*te,
 ovt:   0.30*e + 0.35*a + 0.20*t + 0.15*c,
 tyre:  0.30*e + 0.30*c + 0.20*te + 0.20*t - 0.10*a,
 carWear: 0.25*t + 0.30*te + 0.25*e + 0.20*a,
 };
 Object.keys(scores).forEach(k => scores[k] = Math.round(Math.max(0, Math.min(100, scores[k]))));
 return scores;
 }

 // Compact inline bar for a performance score value (0-100).
 function mkPerfBar(val) {
 const color = val >= 75 ? '#10b981' : val >= 50 ? '#f59e0b' : '#ef4444';
 return `<span style="display:inline-block;min-width:24px;text-align:right;color:${color};font-weight:600;font-size:9px;">${val}</span>`;
 }

 // Renders one scored table (used for both the "meets the floor" and "below the floor" groups).
 function mkScoredTable(rows, idKey, priorityEntries, league) {
 // v6.47.8: a candidate is only worth a look if he beats the driver already under contract.
 const curScore = idKey === 'driId' ? currentDriverScores(priorityEntries, league) : null;
 const scored = rows.map(r => ({ row: r, sc: recruitmentScores(r, priorityEntries, league, idKey) }));
 scored.sort((a, b) => ((b.sc ? b.sc.fit : -Infinity) - (a.sc ? a.sc.fit : -Infinity)));
 let t = `<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:10px;"><tr style="color:#60a5fa;font-weight:700;"><td style="padding:3px;">Name</td><td>OA</td><td>Salary</td><td>Age</td><td>Fit</td>${curScore ? '<td title="Fit difference vs your current driver">vs yours</td>' : ''}${idKey === 'driId' ? '<td colspan="4" style="text-align:center;font-size:9px;">Perf (Dry/Wet/Qua/Rac/OVT/Tyr/Wear)</td>' : ''}</tr>`;
 scored.forEach(({ row: r, sc }) => {
 const score = sc ? sc.fit : null;
 const compCell = sc ? `<div style="font-size:8px;color:#6b7280;white-space:nowrap;">now ${sc.now} · ceil ${sc.ceiling}</div>` : '';
 const nameCell = (idKey === 'driId' && r.driId)
 ? `<a href="DriverProfile.asp?ID=${r.driId}" style="color:#d1d5db;text-decoration:underline;">${esc(r.name)}</a>`
 : esc(r.name);
 const scoreColor = score == null ? '#6b7280' : score >= 55 ? '#10b981' : score >= 35 ? '#f59e0b' : '#ef4444';
 const scoreCell = score != null ? `<strong>${score}</strong>` : `<span style="color:#6b7280;">unavailable</span>`;
 const barCell = `<div style="width:40px;height:4px;background:#1f2937;border-radius:2px;margin:3px auto 0;overflow:hidden;"><div style="height:100%;width:${Math.min(100,score||0)}%;background:${scoreColor};"></div></div>`;
 let perfCell = '';
 if (idKey === 'driId') {
 const ps = calcDriverPerformanceScores(r.fullStats);
 if (ps) {
  perfCell = `<td style="text-align:center;color:#9ca3af;font-size:8px;">${mkPerfBar(ps.dry)}</td><td style="text-align:center;color:#9ca3af;font-size:8px;">${mkPerfBar(ps.wet)}</td><td style="text-align:center;color:#9ca3af;font-size:8px;">${mkPerfBar(ps.quali)}</td><td style="text-align:center;color:#9ca3af;font-size:8px;">${mkPerfBar(ps.race)}</td><td style="text-align:center;color:#9ca3af;font-size:8px;">${mkPerfBar(ps.ovt)}</td><td style="text-align:center;color:#9ca3af;font-size:8px;">${mkPerfBar(ps.tyre)}</td><td style="text-align:center;color:#9ca3af;font-size:8px;">${mkPerfBar(ps.carWear)}</td>`;
 } else {
  perfCell = `<td colspan="4" style="text-align:center;color:#6b7280;font-size:8px;">scan to see ratings</td>`;
 }
 }
 const dFit = (score != null && curScore) ? score - curScore.fit : null;
 const dCell = curScore ? `<td style="text-align:center;color:${dFit == null ? '#6b7280' : dFit >= 2 ? '#10b981' : dFit <= -2 ? '#ef4444' : '#9ca3af'};font-weight:700;font-size:9px;">${dFit == null ? '—' : (dFit >= 0 ? '▲ +' : '▼ ') + dFit}</td>` : '';
 t += `<tr><td style="padding:3px;color:#d1d5db;">${nameCell}</td><td style="text-align:center;color:#10b981;font-weight:700;">${r.OA}</td><td style="text-align:center;color:#9ca3af;">${r.salary}</td><td style="text-align:center;color:#9ca3af;">${r.age ?? ''}</td><td style="text-align:center;color:${scoreColor};font-weight:600;font-size:10px;">${scoreCell}${score != null ? barCell : ''}${compCell}</td>${dCell}${perfCell}</tr>`;
 });
 t += `</table></div>`;
 return t;
 }

  // Renders scanned results as a single ranked table. Real bug fixed 2026-08-11: this function used
  // to re-derive its OWN fixed floor set from priorityEntries (D.driverSelection[league].attributes)
  // and re-apply it as a hard, non-editable "meets ALL minimums" gate on top of whatever the caller
  // already filtered - so a candidate who passed the user's own (possibly lowered/edited) filter-bar
  // threshold could still get silently bucketed into "below" by the original sourced minimum
  // underneath. User's exact complaint: "update the numbers as I want without it failing because in
  // the backend we have the fixed minimums." Filtering is now entirely the filter bar's job (see
  // applyCustomFilters / filterAndRenderMarket, pre-filled from these same sourced minimums but
  // fully editable) - rows arriving here have already been filtered, so this just ranks them.
  function mkFullStatsTable(rows, idKey, priorityEntries, league) {
  // Top Pick callout (2026-08-12, explicit user request: "is there a way to show the top driver
  // sorted by priority... think of the logic here, from the game rules, top user ratings etc").
  // Uses the same recruitmentScore as the table below (weighted sum of real scraped attributes by
  // this league's priority order, with age/weight penalties modeled on pitwall's
  // RecruitmentService) - not a separate heuristic, just surfaced more prominently so the single
  // best-fitting scanned candidate doesn't require scanning down a table to find.
  const scored = rows.map(r => ({ row: r, sc: recruitmentScores(r, priorityEntries, league, idKey) }))
  .filter(s => s.sc != null)
  .sort((a, b) => b.sc.fit - a.sc.fit);
  let h = '';
  const curScoreTop = idKey === 'driId' ? currentDriverScores(priorityEntries, league) : null;
  // v6.47.10: with a current driver the Top Pick is the best UPGRADE (>= +2 Fit); if none beats him,
  // say so instead of highlighting a worse driver.
  const topPool = curScoreTop ? scored.filter(s => s.sc.fit - curScoreTop.fit >= 2) : scored;
  if (topPool.length) {
  const top = topPool[0];
  const r = top.row;
  const nameCell = (idKey === 'driId' && r.driId)
  ? `<a href="DriverProfile.asp?ID=${r.driId}" style="color:#fff;text-decoration:underline;">${esc(r.name)}</a>`
  : esc(r.name);
  h += `<div style="background:linear-gradient(135deg,#10b981,#059669);border-radius:8px;padding:8px 10px;margin-bottom:8px;">
  <div style="font-size:9px;color:rgba(255,255,255,0.85);font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">${curScoreTop ? `🏆 Best upgrade on your current driver (${topPool.length} upgrade${topPool.length !== 1 ? 's' : ''} of ${scored.length} scanned)` : `🏆 Top Pick (best Fit Score of ${scored.length} scanned with real stats)`}</div>
  <div style="font-size:13px;color:#fff;font-weight:700;margin-top:2px;">${nameCell} - OA ${r.OA}, ${esc(r.salary || '')}, age ${r.age ?? '?'} - Fit ${top.sc.fit} <span style="font-weight:600;opacity:0.9;">(now ${top.sc.now} · ceiling ${top.sc.ceiling})</span></div>
  ${curScoreTop ? (() => { const c = compareCandidateToCurrent(top.sc, curScoreTop); return c ? `<div style="font-size:10px;color:rgba(255,255,255,0.95);margin-top:2px;">vs your current driver (${esc(curScoreTop.name)}, Fit ${curScoreTop.fit}): ${(c.dFit >= 0 ? '+' : '') + c.dFit} Fit — ${esc(c.verdict)}${c.notes.length ? ' · ' + esc(c.notes.join(', ')) : ''}</div>` : ''; })() : ''}
  </div>`;
  }
  if (curScoreTop && !topPool.length && scored.length) {
  const dTop = scored[0].sc.fit - curScoreTop.fit;
  h += mkRec(`No scanned candidate beats your current driver (${esc(curScoreTop.name)}, Fit ${curScoreTop.fit}) by 2+ Fit. Best scanned: ${esc(scored[0].row.name)} at ${dTop >= 0 ? '+' : ''}${dTop} Fit.`, 'warn');
  }
  h += mkScoredTable(rows, idKey, priorityEntries, league);
  h += `<div style="font-size:9px;color:#6b7280;margin-top:4px;">Fit = 0.5·Now + 0.3·Ceiling + 0.2·Cost (own heuristic, relative ranking only). Now = league-weighted current skills (Con/Exp/Sta/Mot/Agr — talent excluded); Ceiling = talent + youth runway (talent is untrainable, skills decline from 35); Cost = salary against this league's guidance. The small line under Fit shows Now · Ceiling so a "ready now" and a "long-term" pick can be told apart. The balance now vs future is set in Settings → Driver market priority (win-now / balanced / build-future). Filtering (including any minimums) is controlled by the filter bar above.</div>`;
  return h;
  }

 // v6.47.4: infer the SIGNING league from the live market page itself. GPRO lists only drivers
 // whose OA fits the manager's league (verified live 2026-12-13: an Amateur manager's market ran
 // OA 110 down to ~100; the Rookie market ran 85 down to ~75), so the page's maximum OA equals that
 // league's cap. This rescues the market page from a stale cached league (detectLeagueFresh falls
 // back to the last captured group when the page prints none - after promotion that was still
 // Rookie, which clamped the search to 75-85 in a market that contains no such drivers).
 function leagueFromMarketRows(rows) {
 if (!rows || !rows.length || typeof GPRO_DATA === 'undefined' || !GPRO_DATA.leagues) return null;
 const maxOa = Math.max(...rows.map((r) => parseFloat(r.OA) || 0));
 if (!(maxOa > 0)) return null;
 const caps = Object.entries(GPRO_DATA.leagues)
 .filter(([, v]) => v && v.driverMaxOA)
 .sort((a, b) => a[1].driverMaxOA - b[1].driverMaxOA);
 const exact = caps.find(([, v]) => v.driverMaxOA === maxOa);
 if (exact) return exact[0];
 const atLeast = caps.find(([, v]) => v.driverMaxOA >= maxOa);
 return atLeast ? atLeast[0] : null;
 }

 // Narrows `rows` to only the CHEAP filter-bar fields (Age/Salary/Offers - already on the market
 // row, no profile fetch needed) using whatever's CURRENTLY in the bar, before any expensive
 // per-candidate scan runs. Added 2026-08-11 (v6.8.1) alongside whole-market auto-pagination
 // (v6.8.0): once a "market" can be 700+ candidates, scanning everyone unconditionally isn't
 // practical, but the cheap fields alone (e.g. Rookie's sourced salary ≤$2M/age ≤36 defaults)
 // typically cut that down by more than half before a single network request goes out - real
 // reduction happens here, MARKET_FULL_SCAN_MAX is only the backstop for what's left.
 function cheapFilteredRows(sectionId, idKey, rows) {
 const bar = document.getElementById(`gpro-filterbar-${sectionId}`);
 if (!bar) return rows;
 const fields = filterFieldsFor(idKey);
 const cheapValues = {};
 bar.querySelectorAll('[data-filter-field]').forEach((inp) => {
 const fieldDef = fields.find(f => f.key === inp.getAttribute('data-filter-field'));
 if (fieldDef && !fieldDef.needsScan && inp.value !== '') cheapValues[fieldDef.key] = inp.value;
 });
 return applyCustomFilters(rows, idKey, cheapValues);
 }

 // Runs the real profile scan (shared by both entry points below) and updates `state`/`container`
 // in place. Cheap to call more than once - scanCandidatesFullStats caches per candidate ID, so a
 // second scan (e.g. triggered by Apply Filters after the standalone button already ran one) just
 // reads the cache instead of re-fetching. `rows` should already be cheap-filtered by the caller
 // (see cheapFilteredRows) - this only applies the MARKET_FULL_SCAN_MAX backstop on top.
 async function runMarketScan(idKey, rows, container, state, priorityEntries, league, statusEl) {
 const willScan = Math.min(rows.length, MARKET_FULL_SCAN_MAX);
 const t0 = Date.now();
 if (statusEl) statusEl.textContent = `⏳ Reading ${willScan} candidate profile${willScan !== 1 ? 's' : ''} (narrowed by today's OA/Age/Salary/Offers filters)${willScan > 200 ? ' - this may take a few minutes for a market this size' : ''}...`;
 const enriched = await scanCandidatesFullStats(rows, idKey, (done, total) => {
 if (statusEl) statusEl.textContent = `⏳ Reading candidate profiles: ${done} of ${total}...`;
 });
 const secs = ((Date.now() - t0) / 1000).toFixed(1);
 state.rows = enriched;
 state.hasScanned = true;
 const gotStats = enriched.filter(r => r.fullStats).length;
 const cacheHits = enriched.cacheHits || 0;
 const fetched = Math.max(0, enriched.length - cacheHits);
 let msg = enriched.length
 ? `Scanned ${enriched.length} candidate${enriched.length !== 1 ? 's' : ''} in ${secs}s — ${fetched} profile page${fetched !== 1 ? 's' : ''} fetched now, ${cacheHits} already cached; real stats for ${gotStats}.`
 : 'No candidates left after the cheap OA/Age/Salary/Offers filters — nothing to scan.';
 if (gotStats < enriched.length) msg += ' Some profile pages could not be read (parser may need verifying against real markup).';
 if (enriched.truncatedFrom) msg += ` Only the top ${enriched.length} by OA were scanned out of ${enriched.truncatedFrom} that matched your Age/Salary/Offers filter - narrow those further (e.g. lower the salary cap) to bring the rest into range.`;
 if (statusEl) statusEl.textContent = msg;
 return enriched;
 }

 // Fetches the rest of the market (beyond page 1) exactly once per section, bounded by the filter
 // bar's CURRENT OA-min value (see fetchRemainingMarketPages's oaMinCutoff). Called lazily from
 // both scan entry points below instead of eagerly on page load (2026-08-12, explicit user request:
 // "I thought we said it'd be better and more efficient for me to choose the filters first and then
 // run the search?"). `sectionId` doubles as the market type ('drivers'/'tds') that
 // fetchRemainingMarketPages expects - they're the same string everywhere in this file.
 // `freshPage1Rows` (added 2026-08-13): pass the live DOM read of page 1 when actually on
 // AvailDrivers.asp/AvailTechDirectors.asp; omit it (menu overview command, not physically on that
 // page) and this fetches page 1 for real too, so both entry points get true full coverage.
 //
 // Real bug fixed 2026-08-13: this used to merge the freshly-crawled rows INTO whatever was already
 // in `state.rows` - which started as page 1 + long-lived stale cache (see renderMarketPage), so a
 // driver who'd since been signed by another manager and dropped off the real market stayed in our
 // results forever (mergeMarketRows only ever adds by ID, never removes). Reported live: "the driver
 // market advisor keeps scanning and recommending drivers that are already signed by someone else."
 // A completed full crawl is authoritative - it now REPLACES state.rows outright (page1 ∪ restRows,
 // both freshly fetched just now), and also overwrites the stale cache with this confirmed-current
 // set so a later page load's partial pre-scan view stops perpetuating departed candidates too.
 async function ensureFullMarketFetched(sectionId, idKey, state, statusEl, freshPage1Rows) {
 if (state.hasFetchedFullMarket) return;
 const bar = document.getElementById(`gpro-filterbar-${sectionId}`);
 const oaMinInput = bar && bar.querySelector('[data-filter-field="oaMin"]');
 const oaMinCutoff = (oaMinInput && oaMinInput.value !== '') ? parseFloat(oaMinInput.value) : null;
 if (statusEl) statusEl.textContent = '⏳ Fetching market pages...';
 let page1Rows = freshPage1Rows;
 if (!page1Rows) {
 const basePath = sectionId === 'drivers' ? 'AvailDrivers.asp' : 'AvailTechDirectors.asp';
 try {
 const html = await fetchPageHTML(`${basePath}?Page=1`);
 const doc = new DOMParser().parseFromString(html, 'text/html');
 page1Rows = parseAvailListDOM(doc, idKey) || [];
 } catch (e) { logError('page 1 fetch failed:', e.message); page1Rows = []; }
 }
 const restRows = await fetchRemainingMarketPages(sectionId, idKey, (pagesFetched, candidatesSoFar) => {
 if (statusEl) statusEl.textContent = `⏳ Fetching market pages: page ${pagesFetched}, ${candidatesSoFar} candidates so far${oaMinCutoff != null ? ` (stops once OA drops below ${oaMinCutoff})` : ''}...`;
 }, oaMinCutoff, (page1Rows || []).map((r) => r[idKey]));
 state.rows = mergeMarketRows(page1Rows, restRows, idKey);
 state.hasFetchedFullMarket = true;
 {
 const oas = state.rows.map((r) => parseFloat(r.OA) || 0).filter((v) => v > 0);
 state.marketRange = oas.length ? { min: Math.min(...oas), max: Math.max(...oas), count: state.rows.length } : null;
 }
 const marketEndpoint = sectionId === 'drivers' ? '/AvailDrivers' : '/AvailTDs';
 const marketKey = sectionId === 'drivers' ? 'drivers' : 'tds';
 setStaleData(marketEndpoint, { [marketKey]: state.rows });
 }

 // Reads the filter bar's CURRENT values (whatever the user has typed/edited, pre-filled from
 // sourced minimums but never overridden by them - see mkFilterBar) and (re)renders the container
 // with rows narrowed to those matching every filled-in field. Shared by both entry points below so
 // scanning from either one filters identically afterwards - only the visible filter bar decides
 // what "passes", never a hidden fixed backend minimum (that was the exact bug fixed 2026-08-11).
 function filterAndRenderMarket(sectionId, idKey, container, state, priorityEntries, league) {
 const bar = document.getElementById(`gpro-filterbar-${sectionId}`);
 const statusEl = document.getElementById(`gpro-filterstatus-${sectionId}`);
 if (!bar || !container) return;
 const values = {};
 bar.querySelectorAll('[data-filter-field]').forEach((inp) => { values[inp.getAttribute('data-filter-field')] = inp.value; });
 const filtered = applyCustomFilters(state.rows, idKey, values);
 if (!state.rows.length) {
 // v6.46.1: the market crawl + cheap (OA/Age/Salary/Offers) filters left nobody to scan. The old
 // code rendered an empty table here, which reads exactly like "the filter is broken" - name the
 // active cheap fields instead so the bar can be widened.
 const activeCheap = filterFieldsFor(idKey)
 .filter((f) => !f.needsScan && values[f.key] !== undefined && values[f.key] !== '')
 .map((f) => `${f.label} ${f.dir === 'max' ? '≤' : '≥'} ${values[f.key]}`);
 const rng = state.marketRange ? ` GPRO lists ${state.marketRange.count} drivers on this page set, OA ${state.marketRange.min}–${state.marketRange.max} — set the OA band inside that range.` : '';
 container.innerHTML = mkRec(`No candidates left after the market crawl and the ${activeCheap.length ? activeCheap.join(', ') : 'current'} filter${activeCheap.length === 1 ? '' : 's'}, so there was nothing to scan. Widen or clear an OA / Age / Salary field and press Apply again.${rng}`, 'warn');
 } else if (filtered.length) {
 container.innerHTML = state.hasScanned ? mkFullStatsTable(filtered, idKey, priorityEntries, league) : mkMarketTable(filtered, idKey, null);
 } else {
 // v6.46.0: never leave a silent empty table - explain which filter eliminated the field.
 container.innerHTML = zeroResultHtml(state.rows, idKey, values, priorityEntries, league);
 // v6.46.1: one-click fallback - clear every attribute minimum and re-render the ranked list
 // (the cheap OA/Age/Salary fields stay as they are, they already shaped the scanned pool).
 container.querySelector('#gpro-zero-relax')?.addEventListener('click', () => {
 filterFieldsFor(idKey).forEach((f) => {
 if (!f.needsScan) return;
 const inp = bar.querySelector(`[data-filter-field="${f.key}"]`);
 if (inp) inp.value = '';
 });
 filterAndRenderMarket(sectionId, idKey, container, state, priorityEntries, league);
 });
 container.querySelector('#gpro-zero-relax-tightest')?.addEventListener('click', (ev) => {
 const k = ev.currentTarget.getAttribute('data-key');
 const inp = k ? bar.querySelector(`[data-filter-field="${k}"]`) : null;
 if (inp) inp.value = '';
 filterAndRenderMarket(sectionId, idKey, container, state, priorityEntries, league);
 });
 }
 if (statusEl) statusEl.textContent = !state.rows.length
 ? 'Nothing to scan with the current cheap filters.'
 : filtered.length
 ? `Showing ${filtered.length} of ${state.rows.length} ${state.hasScanned ? 'scanned' : 'listed (market rows only — fill a Con/Tal/… filter and Apply, or press the Scan button, to read profiles)'} candidates matching your filters.`
 : `0 of ${state.rows.length}${state.hasScanned ? ' scanned' : ' listed'} candidates pass every active filter — see the breakdown above.`;
 }

 // Real bug fixed 2026-08-11: attribute filters (Con/Tal/etc) used to only work AFTER a separate
 // "Scan Full Stats" button had already been clicked - "half the filters can't even be filled out"
 // was the exact complaint, since those inputs were disabled until then. Apply Filters is now
 // self-sufficient: fetches the rest of the market if it hasn't yet (see ensureFullMarketFetched,
 // bounded by the current OA-min value), then scans automatically if a filled-in field needs real
 // scraped stats and no scan has run yet, then filters - one button, one step.
 async function applyFilterBar(sectionId, idKey, rows, container, state, priorityEntries, league) {
 const bar = document.getElementById(`gpro-filterbar-${sectionId}`);
 const applyBtn = document.getElementById(`gpro-filterapply-${sectionId}`);
 const statusEl = document.getElementById(`gpro-filterstatus-${sectionId}`);
 if (!bar || !container) return;
 if (applyBtn) applyBtn.disabled = true;
 try {
 await ensureFullMarketFetched(sectionId, idKey, state, statusEl, state.page1Rows);
 } catch (e) {
 if (statusEl) statusEl.textContent = `Market fetch failed: ${e.message}`;
 if (applyBtn) applyBtn.disabled = false;
 return;
 }
 const values = {};
 bar.querySelectorAll('[data-filter-field]').forEach((inp) => { values[inp.getAttribute('data-filter-field')] = inp.value; });
 const fields = filterFieldsFor(idKey);
 const needsScanNow = !state.hasScanned && fields.some((f) => f.needsScan && values[f.key] !== undefined && values[f.key] !== '');
 if (needsScanNow) {
 try {
 const narrowed = cheapFilteredRows(sectionId, idKey, state.rows);
 await runMarketScan(idKey, narrowed, container, state, priorityEntries, league, statusEl);
 } catch (e) {
 if (statusEl) statusEl.textContent = `Scan failed: ${e.message}`;
 if (applyBtn) applyBtn.disabled = false;
 return;
 }
 }
 if (applyBtn) applyBtn.disabled = false;
 filterAndRenderMarket(sectionId, idKey, container, state, priorityEntries, league);
 }

 // Fetches the rest of the market (if not already done), cheap-filters, scans, and renders in one
 // step - the body of the standalone "Scan Full Stats & Filter" button's click handler, pulled out
 // so it can also fire automatically on page load (see autoStart below) without a synthetic click.
 async function runScanAndFilter(sectionId, idKey, container, state, priorityEntries, league, btn) {
 if (btn) btn.disabled = true;
 const statusEl = document.getElementById(`gpro-scan-status-${sectionId}`);
 try {
 await ensureFullMarketFetched(sectionId, idKey, state, statusEl, state.page1Rows);
 const narrowed = cheapFilteredRows(sectionId, idKey, state.rows);
 await runMarketScan(idKey, narrowed, container, state, priorityEntries, league, statusEl);
 filterAndRenderMarket(sectionId, idKey, container, state, priorityEntries, league);
 if (btn) btn.remove();
 } catch (e) {
 if (statusEl) statusEl.textContent = `Scan failed: ${e.message}`;
 if (btn) { btn.disabled = false; btn.textContent = '🔍 Retry scan'; }
 }
 }

 // Wires both entry points for one market section (drivers or TDs) after body(h) has rendered it:
 // the standalone "Scan Full Stats & Filter" button (scans immediately, then applies whatever's
 // currently in the filter bar - pre-filled with sourced minimums, but respects any edits already
 // made) and the filter bar's Apply button (scans only if a filled-in field needs it - see
 // applyFilterBar). rows = the FULL row list shown; priorityEntries = Object.entries of
 // D.driverSelection[league].attributes or D.tdSelection[league].skills.
 // `autoStart` (2026-08-11, explicit user request - "that's the automated search and filtering I
 // want you to do when I open the driver market up"): when the league has sourced numeric targets
 // pre-filled into the filter bar (Rookie/Amateur drivers today), the scan+filter now runs
 // immediately on page load instead of waiting for a click - the user's very first view of the
 // market is already narrowed to real, scanned candidates matching those defaults. Leagues with no
 // sourced targets (filter bar starts empty) skip auto-start, since there'd be nothing to filter by
 // and it would just burn requests scanning the entire market unfiltered.
 function wireScanFullStatsButton(sectionId, idKey, rows, priorityEntries, league, autoStart, page1Rows) {
 const btn = document.getElementById(`gpro-scan-${sectionId}`);
 const container = document.getElementById(`gpro-shortlist-${sectionId}`);
 // Filter state: starts as page 1 + stale cache only (NOT the full market - see
 // ensureFullMarketFetched, which fills this in lazily on first Apply/Scan click), then narrows to
 // whatever the last scan returned once one runs (attribute filters can only ever cover the
 // scanned pool). `hasScanned` decides which renderer (mkMarketTable vs mkFullStatsTable) the
 // filtered view re-uses. Shared between the standalone scan button and the filter bar's Apply
 // button below, so whichever runs first benefits the other. `page1Rows` (the live DOM read of
 // page 1, when actually on the market page) is kept separately so ensureFullMarketFetched can
 // REPLACE `rows` with a fully-fresh set once it runs, instead of merging fresh data into
 // whatever stale cache `rows` may have started with (see that function's bug-fix comment).
 const state = { rows, hasScanned: false, hasFetchedFullMarket: false, page1Rows };
 const applyBtn = document.getElementById(`gpro-filterapply-${sectionId}`);
 if (applyBtn) applyBtn.addEventListener('click', () => applyFilterBar(sectionId, idKey, rows, container, state, priorityEntries, league));
 // Click listener wired regardless of autoStart, so a failed auto-scan's "Retry scan" button (see
 // runScanAndFilter's catch branch) still works - autoStart only decides whether the FIRST run
 // fires immediately or waits for a click.
 if (btn) btn.addEventListener('click', () => runScanAndFilter(sectionId, idKey, container, state, priorityEntries, league, btn));
 if (autoStart && rows.length) runScanAndFilter(sectionId, idKey, container, state, priorityEntries, league, btn);
 }

 async function renderMarketOverview() {
 createPanel('Driver & TD Market');
 body(`<div style="${ST.loading}">Loading market data...</div>`);
 try {
 // DOM-only, per user request - never call /AvailDrivers or /AvailTDs. This menu command can be
 // invoked from any page, so unlike renderMarketPage() there's no live market table to parse -
 // fall back to whatever parseAvailListDOM captured into the stale cache the last time the user
 // (or backgroundCaptureAuxPages) visited AvailDrivers.asp/AvailTechDirectors.asp. No API call
 // is ever made as a fallback; if nothing's cached yet, the section just says so.
  const leagueInfo = await detectLeagueFresh();
  const staleDrivers = getStaleData('/AvailDrivers');
  const staleTds = getStaleData('/AvailTDs');
  let h = '';
  const drivers = (staleDrivers && staleDrivers.data && staleDrivers.data.drivers) || [];
  const tds = (staleTds && staleTds.data && staleTds.data.tds) || [];
  const noDataMsg = (page) => `No cached data yet - visit ${page} once to capture it (never fetched via API).`;
  const league = leagueInfo.league || (typeof GPRO_DATA !== 'undefined' && GPRO_DATA.currentLeague) || 'Amateur';
 // v6.46.0: this menu command also feeds mkShortlistSection, whose future-league logic compares the
 // target league with the league the manager signs in. That global is only set by renderMarketPage,
 // so without this line a menu view could compare against a stale league from an older visit and
 // wrongly enter "future league" mode. The current league IS the signing league here.
 marketSigningLeague = league;
 const cachedCar = getCachedCarData();
 const cash = cachedCar && cachedCar.cash > 0 ? cachedCar.cash : null;
 h += mkDecisionBoard([
 { id: 'gpro-sec-market-drivers', label: 'Drivers', verdict: `${drivers.length} listed`, tone: drivers.length ? 'info' : 'warn' },
 { id: 'gpro-sec-market-tds', label: 'TDs', verdict: `${tds.length} listed`, tone: tds.length ? 'info' : 'warn' },
 ]);
 h += mkSection(`Available Drivers (${drivers.length})`,
  drivers.length ? mkShortlistSection(drivers, 'driId', D.driverSelection && D.driverSelection[league] && D.driverSelection[league].targetOA, cash, league, 'driver', 'drivers', D.driverSelection && D.driverSelection[league] && Object.entries(D.driverSelection[league].attributes)) : mkRec(noDataMsg('AvailDrivers.asp'), 'warn'),
 'gpro-sec-market-drivers');
 h += mkSection(`Available Technical Directors (${tds.length})`,
  tds.length ? mkShortlistSection(tds, 'tdId', D.tdSelection && D.tdSelection[league] && D.tdSelection[league].targetOA, cash, league, 'TD', 'tds', D.tdSelection && D.tdSelection[league] && Object.entries(D.tdSelection[league].skills)) : mkRec(noDataMsg('AvailTechDirectors.asp'), 'warn'),
 'gpro-sec-market-tds');

 // What-to-look-for reference (D.driverSelection, established attribute priorities per
 // league) - was sitting unused in gpro-data.js, found while auditing for dead data 2026-07-19.
 // /AvailDrivers' list view doesn't return per-driver attribute breakdowns (only OA/age/salary),
 // so this can't score individual market rows - shown as a manual-evaluation checklist instead.
 const sel = D.driverSelection && D.driverSelection[league];
 if (sel) {
 let selHtml = `<div style="font-size:9px;color:#9ca3af;margin-bottom:4px;">Target OA: ${sel.targetOA.min}-${sel.targetOA.max}</div>`;
 Object.entries(sel.attributes).sort((a, b) => a[1].priority - b[1].priority).forEach(([attr, info]) => {
 selHtml += mkRow(`${info.priority}. ${attr}`, `${info.target}`);
 selHtml += `<div style="font-size:9px;color:#6b7280;padding-left:8px;margin-bottom:2px;">${info.note}</div>`;
 });
 selHtml += `<div style="font-size:9px;color:#9ca3af;margin-top:4px;">${sel.budget}</div>`;
 h += `<details style="margin-top:8px;"><summary style="cursor:pointer;color:#60a5fa;font-size:11px;font-weight:700;padding:4px 0;">What to look for (${league} league)</summary>${selHtml}</details>`;
 }

 // TD selection guidance (D.tdSelection, sourced from the official GPRO wiki - see gpro-data.js)
 // - Pro/Master/Elite only, TDs are unavailable below Pro.
 const tdSel = D.tdSelection && D.tdSelection[league];
 if (tdSel) {
 let tdSelHtml = `<div style="font-size:9px;color:#9ca3af;margin-bottom:4px;">Target OA: ${tdSel.targetOA.min}-${tdSel.targetOA.max}</div><div style="font-size:9px;color:#f59e0b;margin-bottom:4px;">⚠️ TD OA caps are wiki-sourced and NOT independently confirmed - this project's driver OA caps came from the same wiki and turned out to be wrong (corrected 2026-07-27 via live in-game confirmation). Verify against what the game actually lets you sign before relying on this.</div>`;
 Object.entries(tdSel.skills).sort((a, b) => a[1].priority - b[1].priority).forEach(([skill, info]) => {
 tdSelHtml += mkRow(`${info.priority}. ${skill}`, '');
 tdSelHtml += `<div style="font-size:9px;color:#6b7280;padding-left:8px;margin-bottom:2px;">${info.note}</div>`;
 });
 tdSelHtml += `<div style="font-size:9px;color:#9ca3af;margin-top:4px;">${tdSel.budget}</div>`;
 h += `<details style="margin-top:8px;"><summary style="cursor:pointer;color:#60a5fa;font-size:11px;font-weight:700;padding:4px 0;">What to look for in a TD (${league} league)</summary>${tdSelHtml}</details>`;
 } else if (league === 'Rookie' || league === 'Amateur') {
 h += `<div style="font-size:9px;color:#6b7280;margin-top:4px;">TDs aren't available until Pro league.</div>`;
 }

 h += `<div style="font-size:9px;color:#6b7280;margin-top:4px;">GPRO's default market page (OA-descending, capped at your league) - skill/range filters are GPRO Supporters-only via the API and aren't requested here. Value = OA per $1M salary, plain arithmetic, not a game-mechanic estimate. 🕐 = retiring soon.</div>`;

 body(h);
 wireDecisionBoard();
 if (sel) wireScanFullStatsButton('drivers', 'driId', drivers, Object.entries(sel.attributes), league);
 if (tdSel) wireScanFullStatsButton('tds', 'tdId', tds, Object.entries(tdSel.skills), league);
 } catch (err) {
 body(mkRec(`<strong>Error:</strong> ${err.message}`, 'bad'));
 }
 }

 GM_registerMenuCommand('Season Overview', renderSeasonOverview);
 GM_registerMenuCommand('Sponsor Overview', renderSponsorOverview);
 GM_registerMenuCommand('Driver & TD Market', renderMarketOverview);
 GM_registerMenuCommand('Settings', showSettingsModal);
 GM_registerMenuCommand('Clear Cache', () => {
 // Clear the long-lived page-data cache
 const endpoints = ['/Practice', '/TrackProfile', '/DriProfile', '/Office', '/TyreSuppliers', '/UpdateCar', '/Testing', '/StaffAndFacilities', '/TDProfile', '/NegOverview', '/AvailDrivers', '/AvailTDs', '/Menu'];
 endpoints.forEach(ep => {
 try { GM_setValue('stale_api_' + ep, null); } catch(e) {}
 });
 // Also reset the season track-specs pre-cache flag so backgroundCacheSeasonTrackSpecs
 // re-fetches Calendar.asp + every track on the next gpro.asp visit, rather than staying
 // permanently skipped for a season it thinks is already done.
 try { GM_setValue('gpro_season_specs_cached_season', ''); } catch(e) {}
 alert('Cache cleared (including stale fallback data). Data will be fetched fresh on next page load.');
 location.reload();
 });
 runPassiveCapture();
 init();
})();
