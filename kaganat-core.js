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

export function formatCupCount(val) {
  const n = Math.round(Number(val || 0) * 10) / 10;
  return Number.isFinite(n) ? String(n) : "0";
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
    novicePlace1Team = "", np1m1 = null, np1m2 = null,
    noviceFinalMotion = "",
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
    noviceFirstPlaceTeam: novicePlace1Team,
    noviceFinalPoint: noviceFinalMotion || tournament.noviceFinalPoint || "",
    finalPoint: finalMotion || tournament.finalPoint || "",
    bestSpeaker: bestSpeaker?.name || "",
    bestJudge: bestJudge?.name || "",
    winners: {
      champion1: p1m1?.name || "",
      champion2: p1m2?.name || "",
      noviceChampion1: np1m1?.name || "",
      noviceChampion2: np1m2?.name || "",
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
      uid: (person.uid && !String(person.uid).startsWith("fake_")) ? person.uid : "",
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
    syncSlot("novice_p1_1", "novice_cup", np1m1, novicePlace1Team, "Үйрөнчүктөр финалы — 1-орун (0.5 кубок)"),
    syncSlot("novice_p1_2", "novice_cup", np1m2, novicePlace1Team, "Үйрөнчүктөр финалы — 1-орун (0.5 кубок)"),
    syncSlot("speaker", "speaker", bestSpeaker, "", "Мыкты спикер"),
    syncSlot("judge", "judge", bestJudge, "", "Мыкты калыс")
  ]);
  try {
    localStorage.removeItem("kaganat_public_cache_v4");
    localStorage.removeItem("kaganat_public_cache_v5");
    localStorage.removeItem("kaganat_rating_cache_v4");
    localStorage.removeItem("kaganat_rating_cache_v5");
  } catch (_) {}
}


// ==================== ADMIN TEST SANDBOX HELPERS ====================

const FAKE_TEAM_NAMES = [
  "Ак-Шумкар", "Көк-Бөрү", "Ала-Тоо", "Теңир-Тоо",
  "Хан-Теңири", "Ысык-Көл", "Соң-Көл", "Сары-Челек",
  "Улуу-Тоо", "Бүркүт", "Ак-Илбирс", "Жолборс",
  "Алтын-Көл", "Тулпар", "Арстан", "Кыран",
  "Шумкар", "Жалын", "Бороон", "Чагылган",
  "Алтай", "Орхон", "Эне-Сай", "Талас",
  "Нарын", "Ош-Ордо", "Чүй-Батыр", "Баткен-Нур",
  "Каракол", "Алай", "Кербен", "Токмок"
];

const FAKE_LAST_NAMES = [
  "Асанов", "Усенова", "Кадыров", "Садыкова", "Бекмуратов", "Токтогулова",
  "Мамбетов", "Алиева", "Жумабаев", "Калматова", "Осмонов", "Турсунова",
  "Сыдыков", "Эргешова", "Абдрахманов", "Султанова", "Исаков", "Каримова",
  "Темиров", "Нурматова", "Бакиров", "Жолдошева", "Рыскулов", "Орозова",
  "Кенжебаев", "Айтматова", "Шералиев", "Мырзаева", "Акматов", "Байгазиева",
  "Ташиев", "Жаныбекова"
];

const FAKE_FIRST_NAMES = [
  "Бекзат", "Айгерим", "Нурлан", "Алина", "Эрлан", "Бегимай",
  "Дастан", "Айдана", "Адилет", "Каныкей", "Тимур", "Мээрим",
  "Элдар", "Жазгүл", "Санжар", "Нурайым", "Азамат", "Айчүрөк",
  "Бакыт", "Перизат", "Кайрат", "Гүлзат", "Акжол", "Диана",
  "Улан", "Асел", "Арсен", "Сабина", "Кубаныч", "Айпери",
  "Бекбол", "Назгүл"
];

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export async function createTestTournament(db, user, title = "Тест-турнир БПФ (полигон)") {
  if (!isAdminUser(user)) throw new Error("Админ гана тест-турнир түзө алат.");
  const now = Date.now();
  const tourRef = await addDoc(collection(db, "tournaments"), {
    name: String(title || "Тест-турнир БПФ (полигон)").trim(),
    organizer: "КАГАНАТ (Тест)",
    format: "БПФ",
    date: "Тест",
    year: String(new Date().getFullYear()),
    contact: "Тест-полигон",
    organizerUid: user.uid,
    organizerEmail: (user.email || "").toLowerCase(),
    organizerName: "Админ (Тест)",
    chiefJudgeUid: user.uid,
    chiefJudgeName: "Админ (Тест)",
    status: "registration",
    votingOpen: false,
    tabPublished: false,
    isTest: true,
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
    createdAt: now,
    updatedAt: now
  });

  const tabUrl = `tab.html?id=${encodeURIComponent(tourRef.id)}`;
  await updateDoc(doc(db, "tournaments", tourRef.id), { tabUrl });

  return tourRef.id;
}

export async function seedFakeTeams(db, tournamentId, tournamentName, count = 16, status = "approved", existingCount = 0) {
  let clubPool = [
    { id: "manas", name: "Манас ДК" },
    { id: "manas", name: "Манас ДК" },
    { id: "free", name: "Эркин спикерлер" },
    { id: "free", name: "Эркин спикерлер" },
    { id: "balasagyn", name: "Баласагын" },
    { id: "kaganat", name: "Каганат" }
  ];

  try {
    const cSnap = await getDocs(collection(db, "clubs"));
    const realClubs = cSnap.docs.map(d => ({ id: d.id, name: d.data()?.name || d.id }));
    if (realClubs.length) {
      // Weighted similarly to Kyrgyz league: first two clubs + free speakers appear more often
      clubPool = [...realClubs, realClubs[0], { id: "free", name: "Эркин спикерлер" }, { id: "free", name: "Эркин спикерлер" }];
    }
  } catch (_) {}

  const now = Date.now();
  const tasks = [];
  for (let i = 0; i < count; i++) {
    const idx = existingCount + i;
    const baseName = FAKE_TEAM_NAMES[idx % FAKE_TEAM_NAMES.length];
    const teamName = idx >= FAKE_TEAM_NAMES.length ? `${baseName} ${Math.floor(idx / FAKE_TEAM_NAMES.length) + 1}` : baseName;
    const club = clubPool[idx % clubPool.length];
    const sp1 = `${FAKE_LAST_NAMES[(idx * 2) % FAKE_LAST_NAMES.length]} ${FAKE_FIRST_NAMES[(idx * 2) % FAKE_FIRST_NAMES.length]}`;
    const sp2 = `${FAKE_LAST_NAMES[(idx * 2 + 1) % FAKE_LAST_NAMES.length]} ${FAKE_FIRST_NAMES[(idx * 2 + 1) % FAKE_FIRST_NAMES.length]}`;

    tasks.push(addDoc(collection(db, "tournamentTeams"), {
      tournamentId,
      tournamentName: tournamentName || "Тест-турнир",
      teamName,
      nameChangedCount: 0,
      phone: `+996 700 ${String(100000 + idx).slice(-6)}`,
      clubId: club.id,
      clubName: club.name,
      captainUid: "",
      captainName: sp1,
      captainClub: club.name,
      partnerUid: "",
      partnerName: sp2,
      partnerClub: club.name,
      isSwing: false,
      isFake: true,
      partnerAccepted: true,
      status,
      orgDecisionSeen: true,
      createdAt: now + i,
      updatedAt: now + i
    }));
  }
  await Promise.all(tasks);
}

export async function seedFakeJudges(db, tournamentId, tournamentName, count = 6, existingCount = 0) {
  let clubPool = [
    { id: "manas", name: "Манас ДК" },
    { id: "free", name: "Эркин спикерлер" },
    { id: "balasagyn", name: "Баласагын" },
    { id: "kaganat", name: "Каганат" }
  ];
  try {
    const cSnap = await getDocs(collection(db, "clubs"));
    const realClubs = cSnap.docs.map(d => ({ id: d.id, name: d.data()?.name || d.id }));
    if (realClubs.length) {
      clubPool = [...realClubs, { id: "free", name: "Эркин спикерлер" }];
    }
  } catch (_) {}

  const now = Date.now();
  const tasks = [];
  for (let i = 0; i < count; i++) {
    const idx = existingCount + i;
    const fakeUid = `fake_judge_${now}_${i}`;
    const fullName = `${FAKE_LAST_NAMES[(idx * 3 + 5) % FAKE_LAST_NAMES.length]} ${FAKE_FIRST_NAMES[(idx * 3 + 7) % FAKE_FIRST_NAMES.length]} (Тест)`;
    const club = clubPool[idx % clubPool.length];
    tasks.push(setDoc(doc(db, "tournamentJudges", `${tournamentId}_${fakeUid}`), {
      tournamentId,
      tournamentName: tournamentName || "Тест-турнир",
      uid: fakeUid,
      fullName,
      email: "",
      clubId: club.id,
      clubName: club.name,
      role: "judge",
      status: "accepted",
      isFake: true,
      invitedByUid: "admin_test",
      invitedByName: "Тест-полигон",
      decisionSeen: true,
      createdAt: now + i,
      updatedAt: now + i
    }));
  }
  await Promise.all(tasks);
}

export function generateRandomBpfBallot(isPrelim, user) {
  const posKeys = ["og", "oo", "cg", "co"];
  // Shuffle positions for ranks 1..4
  for (let i = posKeys.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [posKeys[i], posKeys[j]] = [posKeys[j], posKeys[i]];
  }

  const ranks = {};
  const teamPoints = {};
  posKeys.forEach((p, idx) => {
    const rk = idx + 1;
    ranks[p] = rk;
    teamPoints[p] = RANK_TO_POINTS[rk];
  });

  if (!isPrelim) {
    return {
      ranks,
      teamPoints,
      speakers: null,
      submittedByUid: user?.uid || "admin_test",
      submittedByName: "Тест (рандом)",
      submittedAt: Date.now()
    };
  }

  // Pick 4 strictly distinct team sums in [138, 155] so every speaker stays strictly in [68, 78]
  const poolSums = [];
  for (let s = 138; s <= 155; s++) poolSums.push(s);
  for (let i = poolSums.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [poolSums[i], poolSums[j]] = [poolSums[j], poolSums[i]];
  }
  const chosenSums = poolSums.slice(0, 4).sort((a, b) => b - a); // sum1 > sum2 > sum3 > sum4

  const speakers = {};
  posKeys.forEach((p, idx) => {
    const S = chosenSums[idx];
    const minS1 = Math.max(68, S - 78);
    const maxS1 = Math.min(78, S - 68);
    const s1 = randInt(minS1, maxS1);
    const s2 = S - s1;
    speakers[p] = [s1, s2];
  });

  return {
    ranks,
    teamPoints,
    speakers,
    submittedByUid: user?.uid || "admin_test",
    submittedByName: "Тест (рандом)",
    submittedAt: Date.now()
  };
}

export async function seedRandomJudgeVotes(db, tournamentId, prelimRounds, judgesById) {
  const now = Date.now();
  const tasks = [];
  let created = 0;

  for (const r of prelimRounds) {
    for (const room of (r.rooms || [])) {
      const roomJudgeUids = [];
      if (room.chairUid) roomJudgeUids.push(room.chairUid);
      for (const w of (room.wingUids || [])) {
        if (w && !roomJudgeUids.includes(w)) roomJudgeUids.push(w);
      }
      const roomTeamIds = Object.values(room.positions || {}).filter(Boolean);
      for (const jUid of roomJudgeUids) {
        const jName = judgesById[jUid]?.fullName || "Калыс";
        // Simulate 4 speakers from the room voting 6..10 (realistic spread 1..10)
        for (let sIdx = 0; sIdx < Math.min(4, roomTeamIds.length); sIdx++) {
          const fakeVoter = `fake_voter_${r.roundKey}_${room.roomId}_${sIdx}`;
          const docId = `${tournamentId}_${r.roundKey}_${jUid}_${fakeVoter}`;
          const score = randInt(5, 10);
          tasks.push(setDoc(doc(db, "tournamentJudgeVotes", docId), {
            tournamentId,
            roundKey: r.roundKey,
            roundLabel: r.label || `${r.roundNumber}-раунд`,
            judgeUid: jUid,
            judgeName: jName,
            voterUid: fakeVoter,
            teamId: roomTeamIds[sIdx],
            score,
            isFake: true,
            updatedAt: now
          }, { merge: true }));
          created++;
        }
      }
    }
  }
  await Promise.all(tasks);
  return created;
}

export async function deleteTournamentCompletely(db, tournamentId) {
  if (!tournamentId) return;
  const cols = [
    "tournamentTeams",
    "tournamentJudges",
    "tournamentRounds",
    "tournamentJudgeVotes",
    "achievementRequests"
  ];
  for (const colName of cols) {
    try {
      const snap = await getDocs(query(collection(db, colName), where("tournamentId", "==", tournamentId)));
      if (!snap.empty) {
        await Promise.all(snap.docs.map(d => deleteDoc(doc(db, colName, d.id))));
      }
    } catch (_) {}
  }
  await deleteDoc(doc(db, "tournaments", tournamentId));
  try {
    localStorage.removeItem("kaganat_public_cache_v4");
    localStorage.removeItem("kaganat_public_cache_v5");
    localStorage.removeItem("kaganat_rating_cache_v4");
    localStorage.removeItem("kaganat_rating_cache_v5");
  } catch (_) {}
}
