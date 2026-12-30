import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import { getAuth, setPersistence, browserLocalPersistence } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, addDoc, deleteDoc,
  collection, getDocs, query, where
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

export const ADMIN_EMAIL = "aristotelkg@gmail.com";

export const firebaseConfig = {
  apiKey: "AIzaSyDGgPYIWDvuuspxb3NYu52OlbnbqWNZV94",
  authDomain: "kaganat-debate.firebaseapp.com",
  projectId: "kaganat-debate",
  storageBucket: "kaganat-debate.firebasestorage.app",
  messagingSenderId: "114321917284",
  appId: "1:114321917284:web:eaca33c6e488b61b422671",
  measurementId: "G-26WZ9D46ZP"
};

export function initFirebase() {
  const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const db = getFirestore(app);
  setPersistence(auth, browserLocalPersistence).catch(() => {});
  return { app, auth, db };
}

export const BPF_POSITIONS = [
  { key: "og", code: "АӨ", label: "Ачуучу Өкмөт" },
  { key: "oo", code: "АО", label: "Ачуучу Оппозиция" },
  { key: "cg", code: "ЖӨ", label: "Жабуучу Өкмөт" },
  { key: "co", code: "ЖО", label: "Жабуучу Оппозиция" }
];

export const BPF_POS_MAP = Object.fromEntries(BPF_POSITIONS.map(p => [p.key, p]));

export const RANK_TO_POINTS = { 1: 3, 2: 2, 3: 1, 4: 0 };

export const TOURNAMENT_STATUS_LABELS = {
  registration: "Каттоо ачык",
  running: "Өтүп жатат",
  finished: "Аяктады"
};

export function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function splitName(data) {
  if (data && (data.lastName || data.firstName)) {
    return {
      lastName: String(data.lastName || "").trim(),
      firstName: String(data.firstName || "").trim()
    };
  }
  const raw = String((data && (data.name || data.fullName)) || "").trim().replace(/\s+/g, " ");
  if (!raw) return { lastName: "", firstName: "" };
  const parts = raw.split(" ");
  return {
    lastName: parts[0] || "",
    firstName: parts.slice(1).join(" ")
  };
}

export function formatUserName(data) {
  const { lastName, firstName } = splitName(data);
  const joined = `${lastName} ${firstName}`.trim();
  return joined || (data && (data.name || data.fullName || data.displayName || data.email)) || "Дебатчы";
}

export function normalizePersonName(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9ңүө\s-]/gi, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(" ");
}

export function isAdminUser(user) {
  return Boolean(user?.email && user.email.trim().toLowerCase() === ADMIN_EMAIL);
}

export function getTournamentStatus(t) {
  if (!t) return "finished";
  if (t.status === "registration" || t.status === "running" || t.status === "finished") {
    return t.status;
  }
  return "finished";
}

export function isOrgOrAdmin(tournament, user) {
  if (!user || !tournament) return false;
  if (isAdminUser(user)) return true;
  if (tournament.organizerUid && tournament.organizerUid === user.uid) return true;
  if (tournament.organizerEmail && user.email && tournament.organizerEmail.toLowerCase() === user.email.toLowerCase()) return true;
  return false;
}

export function isChiefJudgeOf(tournament, user, judgesList = []) {
  if (!user || !tournament) return false;
  if (tournament.chiefJudgeUid && tournament.chiefJudgeUid === user.uid) return true;
  return judgesList.some(j => j.uid === user.uid && j.role === "chief" && j.status === "accepted");
}

export function canManageTournament(tournament, user, judgesList = []) {
  return isOrgOrAdmin(tournament, user) || isChiefJudgeOf(tournament, user, judgesList);
}

/**
 * Checks whether a user already has an active role (team speaker OR judge) in a tournament.
 * Hard business rule: one user cannot be both a speaker and a judge in the same tournament.
 */
export async function checkUserTournamentConflict(db, tournamentId, uid, ignoreTeamId = "") {
  if (!tournamentId || !uid) return { role: null, record: null };

  const [teamsSnap, judgesSnap] = await Promise.all([
    getDocs(query(collection(db, "tournamentTeams"), where("tournamentId", "==", tournamentId))),
    getDocs(query(collection(db, "tournamentJudges"), where("tournamentId", "==", tournamentId)))
  ]);

  for (const d of teamsSnap.docs) {
    if (ignoreTeamId && d.id === ignoreTeamId) continue;
    const t = d.data() || {};
    if (t.status === "rejected" || t.status === "cancelled") continue;
    if (t.captainUid === uid || t.partnerUid === uid) {
      return { role: "team", record: { id: d.id, ...t } };
    }
  }

  for (const d of judgesSnap.docs) {
    const j = d.data() || {};
    if (j.status === "declined" || j.status === "removed") continue;
    if (j.uid === uid) {
      return { role: "judge", record: { id: d.id, ...j } };
    }
  }

  return { role: null, record: null };
}

/**
 * Loads all active (non-finished) tournaments where the user is Admin, Chief Organizer, or accepted Chief Judge.
 */
export async function getActiveManagedTournaments(db, user) {
  if (!user) return [];
  try {
    const [tSnap, myJudgesSnap] = await Promise.all([
      getDocs(collection(db, "tournaments")),
      getDocs(query(collection(db, "tournamentJudges"), where("uid", "==", user.uid))).catch(() => null)
    ]);

    const chiefTourIds = new Set();
    myJudgesSnap?.docs.forEach(d => {
      const j = d.data() || {};
      if (j.role === "chief" && j.status === "accepted" && j.tournamentId) {
        chiefTourIds.add(j.tournamentId);
      }
    });

    const isAdmin = isAdminUser(user);
    const list = tSnap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .filter(t => {
        const st = getTournamentStatus(t);
        if (st === "finished") return false;
        if (isAdmin) return true;
        if (t.organizerUid === user.uid) return true;
        if (t.chiefJudgeUid === user.uid) return true;
        if (chiefTourIds.has(t.id)) return true;
        return false;
      })
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    return list;
  } catch (err) {
    console.warn("Managed tournaments nav load error:", err);
    return [];
  }
}

/**
 * Dynamically renders links to active managed tournaments inside a navigation container.
 */
export async function renderManagedTournamentsNav(db, user, containerEl, { mode = "a", activeTournamentId = "", extraClass = "" } = {}) {
  if (!containerEl) return [];
  containerEl.querySelectorAll("[data-managed-tour-nav]").forEach(el => el.remove());
  if (!user) return [];

  const list = await getActiveManagedTournaments(db, user);
  for (const t of list) {
    const isActive = activeTournamentId && activeTournamentId === t.id;
    const href = `manage.html?id=${encodeURIComponent(t.id)}`;
    const title = t.name || "Турнир";
    if (mode === "li") {
      const li = document.createElement("li");
      li.setAttribute("data-managed-tour-nav", t.id);
      li.innerHTML = `<a href="${href}" class="${isActive ? "active" : ""} ${extraClass}" style="border-color:#ac8951 !important;color:#48658f !important;font-weight:700;" title="Турнирди башкаруу">⚖️ ${esc(title)}</a>`;
      containerEl.appendChild(li);
    } else {
      const a = document.createElement("a");
      a.setAttribute("data-managed-tour-nav", t.id);
      a.href = href;
      a.className = `${extraClass} ${isActive ? "active" : ""}`.trim();
      a.style.cssText = "border-color:#ac8951 !important;font-weight:700;";
      a.title = "Турнирди башкаруу";
      a.textContent = `⚖️ ${title}`;
      containerEl.appendChild(a);
    }
  }
  return list;
}

/**
 * Approves a tournament organization request from "applications" and creates the tournament in "tournaments".
 */
export async function approveTournamentApplication(db, appId, appData) {
  const now = Date.now();
  const year = String(appData.year || new Date().getFullYear()).trim();
  const tourRef = await addDoc(collection(db, "tournaments"), {
    name: String(appData.title || "Жаңы турнир").trim(),
    organizer: String(appData.club || appData.organizerName || "").trim(),
    format: String(appData.format || "БПФ").trim(),
    date: String(appData.date || "").trim(),
    year,
    contact: String(appData.contact || "").trim(),
    organizerUid: appData.organizerUid || "",
    organizerEmail: String(appData.organizerEmail || "").toLowerCase(),
    organizerName: appData.organizerName || "",
    chiefJudgeUid: "",
    chiefJudgeName: "",
    status: "registration",
    votingOpen: false,
    tabPublished: false,
    tabSettings: {
      prelimRounds: 3,
      breakStage: "sf"
    },
    winners: {
      champion1: "",
      champion2: "",
      bestSpeaker: "",
      bestJudge: ""
    },
    applicationId: appId,
    createdAt: now,
    updatedAt: now
  });

  const tabUrl = `tab.html?id=${encodeURIComponent(tourRef.id)}`;
  await updateDoc(doc(db, "tournaments", tourRef.id), { tabUrl });

  await setDoc(doc(db, "applications", appId), {
    status: "approved",
    tournamentId: tourRef.id,
    decisionSeen: false,
    decisionAt: now,
    updatedAt: now
  }, { merge: true });

  return tourRef.id;
}

export async function rejectTournamentApplication(db, appId) {
  const now = Date.now();
  await setDoc(doc(db, "applications", appId), {
    status: "rejected",
    decisionSeen: false,
    decisionAt: now,
    updatedAt: now
  }, { merge: true });
}

/**
 * Finalizes a tournament ("Турнир аяктады") and syncs winners/awards into both tournaments/{id}
 * and achievementRequests using deterministic slot IDs so rating.html, profile.html, cabinet.html,
 * tournament.html, and index.html stay 100% consistent without duplicates.
 */
export async function finalizeTournamentAndSyncRating(db, tournamentId, tournament, resultPayload) {
  const now = Date.now();
  const tourName = tournament.name || "Турнир";
  const tourYear = String(tournament.year || new Date().getFullYear());

  const {
    place1Team = "", p1m1 = null, p1m2 = null,
    place2Team = "", p2m1 = null, p2m2 = null,
    place3Team = "", p3m1 = null, p3m2 = null,
    bestSpeaker = null,
    bestJudge = null,
    finalMotion = ""
  } = resultPayload;

  await updateDoc(doc(db, "tournaments", tournamentId), {
    status: "finished",
    votingOpen: false,
    tabPublished: true,
    firstPlaceTeam: place1Team,
    secondPlaceTeam: place2Team,
    thirdPlaceTeam: place3Team,
    finalPoint: finalMotion || tournament.finalPoint || "",
    bestSpeaker: bestSpeaker?.name || "",
    bestJudge: bestJudge?.name || "",
    winners: {
      champion1: p1m1?.name || "",
      champion2: p1m2?.name || "",
      bestSpeaker: bestSpeaker?.name || "",
      bestJudge: bestJudge?.name || ""
    },
    finishedAt: now,
    updatedAt: now
  });

  const syncSlot = async (slotKey, type, person, teamName, note) => {
    const docId = `admin_${tournamentId}_${slotKey}`;
    const ref = doc(db, "achievementRequests", docId);
    if (!person || !person.name) {
      await deleteDoc(ref).catch(() => {});
      return;
    }
    const cleanName = String(person.name).trim();
    const key = normalizePersonName(cleanName);
    await setDoc(ref, {
      tournamentId,
      tournament: tourName,
      year: tourYear,
      type,
      note,
      status: "approved",
      approvedBy: ADMIN_EMAIL,
      uid: person.uid || "",
      fullName: cleanName,
      nameKey: key,
      email: person.email || "",
      clubId: person.clubId || "free",
      clubName: person.clubName || "Эркин спикерлер",
      league: person.league || "Кыргыз лигасы",
      teamName: teamName || "",
      decisionSeen: false,
      decisionAt: now,
      createdAt: now,
      updatedAt: now
    }, { merge: true });
  };

  await Promise.all([
    syncSlot("p1_1", "cup", p1m1, place1Team, "1-орун (Жеңүүчү)"),
    syncSlot("p1_2", "cup", p1m2, place1Team, "1-орун (Жеңүүчү)"),
    syncSlot("p2_1", "place2", p2m1, place2Team, "2-орун (Финалист)"),
    syncSlot("p2_2", "place2", p2m2, place2Team, "2-орун (Финалист)"),
    syncSlot("p3_1", "place3", p3m1, place3Team, "3-орун"),
    syncSlot("p3_2", "place3", p3m2, place3Team, "3-орун"),
    syncSlot("speaker", "speaker", bestSpeaker, "", "Мыкты спикер"),
    syncSlot("judge", "judge", bestJudge, "", "Мыкты калыс")
  ]);
}
