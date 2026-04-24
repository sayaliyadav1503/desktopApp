/**
 * Kho-Kho Pro Scorer Logic v4.2 (Full API Integration)
 * Comprehensive logic with Buffer Timers, Role Switching, and Batch Management.
 * Updates: Database Integration, Auto-Sync, and Dynamic Rosters.
 */

let TURN_DURATION = 540; // Default, updated dynamically via init()
const APP_ID = "KHO-PRO-v4.2"; // Added back to fix ReferenceError in goToScoresheet
const METHODS = ["Simple Touch", "Sudden Attack", "Pole Dive", "Out of Field", "Technical Out", "Dive", "Tap"];
const FOUL_TYPES = ["Late Entry", "Warning", "Yellow Card", "Red Card", "Retired", "Official Protest"];

// API Configuration
const urlParams = new URLSearchParams(window.location.search);
const MATCH_ID = urlParams.get('matchId') || 1; 
const API_BASE = "http://localhost:3000/api";

let state = {
    matchStatus: 'NOT STARTED', 
    matchTime: 0,           
    totalMatchTime: 0,      
    bufferTime: 0,          
    isBufferActive: false,  
    turn: 1,
    directionFlip: false,
    manualRoleOverride: null,
    foulSelection: { team: null, player: null, type: null },
    playerStats: { A: {}, B: {} }, 
    playerRunningStats: { A: {}, B: {} }, 
    teams: {
        A: { 
            id: null,
            name: "Loading...", 
            color: null,
            score: 0, 
            fouls: 0, 
            turnScores: { 1: 0, 2: 0, 3: 0, 4: 0 }, 
            roster: [], 
            inPlayPool: [], 
            activeBatch: [], 
            batchStatus: [true, true, true]
        },
        B: { 
            id: null,
            name: "Loading...", 
            color: null,
            score: 0, 
            fouls: 0, 
            turnScores: { 1: 0, 2: 0, 3: 0, 4: 0 }, 
            roster: [], 
            inPlayPool: [], 
            activeBatch: [], 
            batchStatus: [true, true, true]
        }
    },
    heatmaps: { 1: [], 2: [], 3: [], 4: [] },
    batchQueues: { A: [], B: [] },
    runnerClocks: [0, 0, 0],
    focusRunnerIdx: 0,
    log: [],
    pendingCoords: null,
    controlAction: null,
    queueEditSlot: { batchIdx: null, posIdx: null } 
};

let timer = null;

/**
 * Helper to fetch database ID from jersey number
 * Uses loose equality (==) because kit numbers can be strings or integers.
 */
function getPlayerId(teamKey, number) {
    const player = state.teams[teamKey].roster.find(p => p.number == number);
    return player ? player.id : null;
}

/**
 * Initialization: Fetches Match, Roster, and Saved State from API
 */
async function init() {
    try {
        const response = await fetch(`${API_BASE}/matches/${MATCH_ID}/init`);
        
        if (!response.ok) {
            throw new Error(`Server responded with ${response.status}: ${response.statusText}`);
        }

        const data = await response.json();

        if (!data || !data.match) {
            console.error("Match record is missing in the database.");
            document.getElementById('ui-team-a-name').textContent = "MATCH NOT FOUND";
            return;
        }

        // 1. Dynamic Match Configuration
        TURN_DURATION = data.match.max_time_per_turn || 540;
        state.teams.A.id = data.match.team_a_id;
        state.teams.B.id = data.match.team_b_id;
        state.teams.A.name = data.match.team_a_name;
        state.teams.B.name = data.match.team_b_name;
        state.teams.A.color = data.match.team_a_color;
        state.teams.B.color = data.match.team_b_color;

        // 2. Roster Mapping (Preserving database IDs)
        const mapRoster = (players) => (players || []).map(p => ({
            id: p.id,
            number: p.kit_no,
            name: `${p.first_name} ${p.last_name}`.trim()
        }));
        state.teams.A.roster = mapRoster(data.players_a);
        state.teams.B.roster = mapRoster(data.players_b);

        // 3. Pool Initialization
        state.teams.A.inPlayPool = state.teams.A.roster.slice(0, 9).map(p => p.number);
        state.teams.B.inPlayPool = state.teams.B.roster.slice(0, 9).map(p => p.number);

        // 4. State Restoration (if saved_state exists in DB)
        if (data.saved_state) {
            state.matchTime = data.saved_state.match_time || 0;
            state.totalMatchTime = data.saved_state.total_match_time || 0;
            state.turn = data.saved_state.turn || 1;
            state.teams.A.score = data.saved_state.score_a || 0;
            state.teams.B.score = data.saved_state.score_b || 0;
            state.teams.A.fouls = data.saved_state.fouls_a || 0;
            state.teams.B.fouls = data.saved_state.fouls_b || 0;
            
            const parseBatch = (b) => {
                try { return typeof b === 'string' ? JSON.parse(b) : (b || []); } 
                catch(e) { return []; }
            };
            state.teams.A.activeBatch = parseBatch(data.saved_state.active_batch_a);
            state.teams.B.activeBatch = parseBatch(data.saved_state.active_batch_b);
        }

        // 5. Default Batch fallback
        if (!state.teams.A.activeBatch.length) state.teams.A.activeBatch = state.teams.A.inPlayPool.slice(0, 3);
        if (!state.teams.B.activeBatch.length) state.teams.B.activeBatch = state.teams.B.inPlayPool.slice(0, 3);

        // 6. UI Synchronization
        document.getElementById('ui-team-a-name').textContent = state.teams.A.name;
        document.getElementById('ui-team-b-name').textContent = state.teams.B.name;
        if (state.teams.A.color) document.getElementById('ui-team-a-name').style.color = state.teams.A.color;
        if (state.teams.B.color) document.getElementById('ui-team-b-name').style.color = state.teams.B.color;

        renderChasers();
        updateUI();
        updateLogUI();
        lucide.createIcons();

        if (localStorage.getItem("theme") === "light") {
            document.body.classList.add("light-mode");
        }
    } catch (err) {
        console.error("Initialization error:", err);
        const footerMsg = document.getElementById('footer-msg');
        if (footerMsg) footerMsg.textContent = "Match Initialization Failed";
    }
}

/**
 * Background Sync: Stores current match progress in DB
 */
async function syncState() {
    if (state.matchStatus !== 'LIVE') return;
    try {
        await fetch(`${API_BASE}/matches/${MATCH_ID}/state`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                matchTime: state.matchTime, totalMatchTime: state.totalMatchTime, turn: state.turn,
                score_a: state.teams.A.score, score_b: state.teams.B.score,
                fouls_a: state.teams.A.fouls, fouls_b: state.teams.B.fouls,
                activeBatchA: JSON.stringify(state.teams.A.activeBatch),
                activeBatchB: JSON.stringify(state.teams.B.activeBatch)
            })
        });
    } catch (err) {}
}

function toggleTheme() {
    document.body.classList.toggle("light-mode");
    localStorage.setItem("theme", document.body.classList.contains("light-mode") ? "light" : "dark");
}

function getRoles() {
    if (state.manualRoleOverride) {
        const chaserTeam = state.manualRoleOverride;
        const runnerTeam = chaserTeam === 'A' ? 'B' : 'A';
        return { chaserTeam, runnerTeam };
    }
    const chaserTeam = (state.turn % 2 !== 0) ? 'A' : 'B';
    const runnerTeam = chaserTeam === 'A' ? 'B' : 'A';
    return { chaserTeam, runnerTeam };
}

function toggleTeams() {
    const current = getRoles().chaserTeam;
    state.manualRoleOverride = current === 'A' ? 'B' : 'A';
    state.log.unshift({ type: 'CONTROL', action: 'ROLE_SWITCH', reason: `Manual switch: ${state.teams[state.manualRoleOverride].name} attacking`, time: formatTime(state.matchTime), turn: state.turn });
    updateUI(); renderChasers(); updateLogUI();
}

function getPlayerName(teamKey, number) {
    const p = state.teams[teamKey].roster.find(player => player.number == number);
    return p ? p.name : `Player ${number}`;
}

function eToggle() {
    if (state.matchStatus === 'LIVE') requestControlAction('PAUSE');
    else startMatch();
}

function startMatch() {
    state.matchStatus = 'LIVE';
    if (timer) clearInterval(timer);
    timer = setInterval(tick, 1000);
    updateUI();
}

function pauseMatch() {
    state.matchStatus = 'PAUSED';
    if (timer) clearInterval(timer);
    updateUI();
}

function tick() {
    if (state.matchStatus !== 'ENDED' && state.matchStatus !== 'PAUSED') {
        state.totalMatchTime++;
    }

    if (state.matchStatus === 'LIVE') {
        state.matchTime++; 
        
        if (state.isBufferActive) {
            state.bufferTime++; 
        } else {
            const { runnerTeam } = getRoles();
            if (state.teams[runnerTeam].batchStatus[state.focusRunnerIdx]) {
                state.runnerClocks[state.focusRunnerIdx]++;
            }
        }

        // Periodic Sync
        if (state.matchTime % 10 === 0) syncState();

        if (state.matchTime >= TURN_DURATION) {
            state.controlAction = 'END_TURN';
            confirmControlAction();
        }
    }
    updateUI();
}

function formatTime(s) {
    const m = Math.floor(s / 60);
    return `${m.toString().padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;
}

function updateUI() {
    const { chaserTeam, runnerTeam } = getRoles();
    
    // Clocks
    if (document.getElementById('match-clock')) document.getElementById('match-clock').textContent = formatTime(state.matchTime);
    if (document.getElementById('total-clock')) document.getElementById('total-clock').textContent = formatTime(state.totalMatchTime);
    
    // Scores and Fouls
    if (document.getElementById('score-a')) document.getElementById('score-a').textContent = state.teams.A.score;
    if (document.getElementById('score-b')) document.getElementById('score-b').textContent = state.teams.B.score;
    if (document.getElementById('foul-a')) document.getElementById('foul-a').textContent = state.teams.A.fouls;
    if (document.getElementById('foul-b')) document.getElementById('foul-b').textContent = state.teams.B.fouls;

    // Roles
    const roleA = document.getElementById('role-a');
    const roleB = document.getElementById('role-b');
    if (roleA && roleB) {
        roleA.textContent = chaserTeam === 'A' ? 'Attacking' : 'Defending';
        roleB.textContent = chaserTeam === 'B' ? 'Attacking' : 'Defending';
    }

    const fieldLock = document.getElementById('field-lock');
    const btn = document.getElementById('btn-toggle');
    const hint = document.getElementById('role-hint');

    if (state.matchStatus === 'LIVE') {
        if (btn) btn.innerHTML = '<i data-lucide="pause" class="w-4 h-4 fill-current"></i> PAUSE';
        if (fieldLock) fieldLock.classList.add('hidden');
        if (hint) { 
            hint.textContent = state.isBufferActive ? "SELECT NEXT RUNNER" : "Match LIVE"; 
            hint.className = state.isBufferActive ? "text-[9px] font-bold text-rose-500 uppercase tracking-widest" : "text-[9px] font-bold text-green-400 uppercase tracking-widest"; 
        }
    } else {
        if (btn) btn.innerHTML = '<i data-lucide="play" class="w-4 h-4 fill-current"></i> START';
        if (fieldLock) fieldLock.classList.remove('hidden');
        const lockLabel = document.getElementById('lock-label');
        if (lockLabel) lockLabel.textContent = "Field Locked";
    }

    if (document.getElementById('turn-display')) document.getElementById('turn-display').textContent = `Turn ${state.turn}/4`;

    renderRunners(runnerTeam);
    renderQueuePreview(runnerTeam);
    renderBatchEditor();
    
    lucide.createIcons();
}

function renderRunners(domKey) {
    const list = document.getElementById('runners-list'); if (!list) return;
    list.innerHTML = '';
    const team = state.teams[domKey];
    
    team.activeBatch.forEach((p, idx) => {
        if (team.batchStatus[idx] === false) return; 
        const isActive = (state.focusRunnerIdx === idx && state.matchStatus === 'LIVE' && !state.isBufferActive);
        
        const card = document.createElement('div');
        const bufferStyle = state.isBufferActive ? 'ring-4 ring-rose-500/50 scale-105 animate-pulse' : '';
        
        card.className = `p-3 rounded-xl border-2 transition-all cursor-pointer flex items-center justify-between ${
            isActive ? 'bg-blue-600/20 border-blue-500' : 'bg-slate-800 border-slate-700'
        } ${bufferStyle}`;

        card.onclick = () => {
            if (state.isBufferActive) {
                state.runnerClocks[idx] += state.bufferTime;
                state.isBufferActive = false;
                state.bufferTime = 0;
            }
            state.focusRunnerIdx = idx;
            updateUI();
        };

        card.innerHTML = `
        <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-lg bg-slate-700 flex items-center justify-center font-black text-xs ${isActive ? 'bg-blue-500 text-white' : ''}">#${p}</div>
            <div>
                <div class="text-[10px] font-black text-white uppercase">${getPlayerName(domKey, p)}</div>
                <div class="text-[8px] ${isActive ? 'text-blue-400' : 'text-slate-500'} font-bold uppercase">
                    ${isActive ? 'Tracking' : state.isBufferActive ? 'SELECT NOW' : 'In Field'}
                </div>
            </div>
        </div>
        <div class="text-right font-mono font-bold text-xs text-white">
            ${formatTime(state.runnerClocks[idx])}
        </div>`;
        list.appendChild(card);
    });
}

function cyclePlayerAtPosition(teamKey, posIdx) {
    const pool = state.teams[teamKey].inPlayPool;
    const currentBatch = state.teams[teamKey].activeBatch;
    const current = currentBatch[posIdx];
    
    let nextIdx = (pool.indexOf(current) + 1) % pool.length;
    while (currentBatch.includes(pool[nextIdx]) && pool[nextIdx] !== current) {
        nextIdx = (nextIdx + 1) % pool.length;
    }
    state.teams[teamKey].activeBatch[posIdx] = pool[nextIdx];
    state.runnerClocks[posIdx] = 0; 
    updateUI();
}

function renderQueuePreview(teamKey) {
    const container = document.getElementById('queue-preview'); if (!container) return;
    container.innerHTML = '';
    const pool = state.teams[teamKey].inPlayPool;

    const getAuto = (offset) => {
        const last = state.teams[teamKey].activeBatch[2];
        const start = (pool.indexOf(last) + 1 + offset * 3) % pool.length;
        return [pool[start % pool.length], pool[(start + 1) % pool.length], pool[(start + 2) % pool.length]];
    };

    const batches = [
        state.batchQueues[teamKey][0] || getAuto(0), 
        state.batchQueues[teamKey][1] || getAuto(1)
    ];

    batches.forEach((batchPlayers, batchIdx) => {
        const isEditingThisBatch = state.queueEditSlot.batchIdx === batchIdx;
        const div = document.createElement('div');
        div.className = `flex flex-col p-2 rounded border transition-all ${isEditingThisBatch ? 'border-amber-500 bg-amber-500/10' : 'border-slate-800 bg-slate-950/40'} mb-2`;
        
        div.innerHTML = `
            <div class="flex items-center justify-between mb-1.5">
                <span class="text-[8px] font-black ${isEditingThisBatch ? 'text-amber-500' : 'text-slate-600'} uppercase">Batch ${batchIdx + 2}</span>
                <button onclick="toggleQueueEdit('${teamKey}', ${batchIdx})" class="text-[7px] font-black uppercase px-2 py-0.5 rounded bg-slate-800 text-slate-400 hover:text-white">
                    ${isEditingThisBatch ? 'Close' : 'Edit'}
                </button>
            </div>
            <div class="flex gap-1">
                ${batchPlayers.map((num, pPos) => {
                    const isFocusedSlot = isEditingThisBatch && state.queueEditSlot.posIdx === pPos;
                    return `
                    <button onclick="focusQueueSlot(${batchIdx}, ${pPos})" 
                            class="flex-1 py-1.5 rounded text-[10px] font-black border transition-all ${
                                isFocusedSlot ? 'bg-amber-500 text-black border-white shadow-lg' : 'bg-slate-900 text-slate-300 border-slate-800'
                            }">
                        #${num}
                    </button>`;
                }).join('')}
            </div>`;
        container.appendChild(div);

        if (isEditingThisBatch) {
            const rosterDiv = document.createElement('div');
            rosterDiv.className = "mt-2 pt-2 border-t border-amber-500/30 grid grid-cols-4 gap-1";
            pool.forEach(pNum => {
                const isAlreadyInThisBatch = batchPlayers.includes(pNum);
                const isCurrentlyInField = state.teams[teamKey].activeBatch.includes(pNum);
                const pBtn = document.createElement('button');
                pBtn.className = `h-7 rounded text-[8px] font-black border transition-all ${
                    isAlreadyInThisBatch ? 'bg-slate-800 text-slate-600 border-slate-800 opacity-30 cursor-not-allowed' : 
                    isCurrentlyInField ? 'bg-blue-600/20 text-blue-400 border-blue-900 opacity-50' :
                    'bg-slate-900 text-white border-slate-700 hover:bg-amber-600 hover:border-amber-500'
                }`;
                pBtn.textContent = `#${pNum}`;
                if (!isAlreadyInThisBatch) {
                    pBtn.onclick = () => selectQueuePlayer(teamKey, batchIdx, state.queueEditSlot.posIdx, pNum);
                }
                rosterDiv.appendChild(pBtn);
            });
            div.appendChild(rosterDiv);
        }
    });
}

function toggleQueueEdit(teamKey, batchIdx) {
    if (state.queueEditSlot.batchIdx === batchIdx) {
        state.queueEditSlot = { batchIdx: null, posIdx: null };
    } else {
        state.queueEditSlot = { batchIdx: batchIdx, posIdx: 0 };
    }
    updateUI();
}

function focusQueueSlot(batchIdx, posIdx) {
    if (state.queueEditSlot.batchIdx === batchIdx) {
        state.queueEditSlot.posIdx = posIdx;
        updateUI();
    }
}

function selectQueuePlayer(teamKey, batchIdx, posIdx, playerNum) {
    const pool = state.teams[teamKey].inPlayPool;
    if (!state.batchQueues[teamKey][batchIdx]) {
        const last = state.teams[teamKey].activeBatch[2];
        const start = (pool.indexOf(last) + (batchIdx + 1) * 3) % pool.length;
        state.batchQueues[teamKey][batchIdx] = [pool[start % pool.length], pool[(start + 1) % pool.length], pool[(start + 2) % pool.length]];
    }
    state.batchQueues[teamKey][batchIdx][posIdx] = playerNum;
    if (state.queueEditSlot.posIdx < 2) state.queueEditSlot.posIdx++;
    updateUI();
}

function openBatchManager() { 
    const modal = document.getElementById('batch-manager-modal');
    if (modal) {
        modal.classList.remove('hidden'); 
        state.queueEditSlot = { batchIdx: 0, posIdx: 0 }; 
        renderBatchManagerSlots(); 
        renderBatchRoster(); 
    }
}
function closeBatchManager() { document.getElementById('batch-manager-modal').classList.add('hidden'); }

function renderBatchManagerSlots() {
    const { runnerTeam } = getRoles();
    const pool = state.teams[runnerTeam].inPlayPool;
    const last = state.teams[runnerTeam].activeBatch[2];
    const getAuto = (o) => { const s = (pool.indexOf(last) + 1 + o * 3) % pool.length; return [pool[s%pool.length], pool[(s+1)%pool.length], pool[(s+2)%pool.length]]; };
    const master = [...(state.batchQueues[runnerTeam][0] || getAuto(0)), ...(state.batchQueues[runnerTeam][1] || getAuto(1)), ...(state.batchQueues[runnerTeam][2] || getAuto(2))];
    [0,1,2,3,4,5,6,7,8].forEach(s => {
        const b = document.getElementById(`slot-${s}`);
        const bIdx = Math.floor(s / 3);
        const pIdx = s % 3;
        const isFocused = state.queueEditSlot.batchIdx === bIdx && state.queueEditSlot.posIdx === pIdx;
        if(b) { 
            b.textContent = `#${master[s] || '?'}`; 
            b.className = isFocused ? 'h-9 border-2 border-amber-500 bg-amber-500/10 rounded text-[9px] font-black text-amber-500' : 'h-9 border border-slate-700 rounded text-[9px] font-black text-slate-400 bg-slate-800'; 
            b.onclick = () => { state.queueEditSlot = { batchIdx: bIdx, posIdx: pIdx }; renderBatchManagerSlots(); };
        }
    });
}

function renderBatchRoster() {
    const { runnerTeam } = getRoles();
    const g = document.getElementById('batch-roster-grid'); if(!g) return; g.innerHTML = '';
    state.teams[runnerTeam].inPlayPool.forEach(p => {
        const inF = state.teams[runnerTeam].activeBatch.includes(p);
        g.innerHTML += `<button onclick="${inF ? '' : `assignToQueue('${p}')`}" class="h-10 border border-slate-700 rounded text-[10px] font-bold ${inF ? 'opacity-30' : 'text-white hover:bg-amber-600'}">#${p}</button>`;
    });
}

function assignToQueue(p) {
    const { runnerTeam } = getRoles();
    const b = state.queueEditSlot.batchIdx;
    const s = state.queueEditSlot.posIdx;
    if (!state.batchQueues[runnerTeam][b]) state.batchQueues[runnerTeam][b] = ["?","?","?"];
    state.batchQueues[runnerTeam][b][s] = p;
    let nextIdx = s + 1;
    let nextBatch = b;
    if (nextIdx > 2) { nextIdx = 0; nextBatch = (b + 1) % 3; }
    state.queueEditSlot = { batchIdx: nextBatch, posIdx: nextIdx };
    renderBatchManagerSlots(); updateUI();
}

function openSubstitution() { 
    const modal = document.getElementById('sub-modal'); 
    if (modal) { modal.classList.remove('hidden'); renderSubGrids(); lucide.createIcons(); }
}
function closeSubModal() { document.getElementById('sub-modal').classList.add('hidden'); }

function renderSubGrids() {
    const gridA = document.getElementById('sub-grid-a');
    const gridB = document.getElementById('sub-grid-b');
    if (!gridA || !gridB) return;
    gridA.innerHTML = ''; gridB.innerHTML = '';
    const { runnerTeam } = getRoles();
    const populate = (teamKey, grid) => {
        state.teams[teamKey].roster.forEach(p => {
            const inPool = state.teams[teamKey].inPlayPool.includes(p.number);
            const inField = (teamKey === runnerTeam && state.teams[teamKey].activeBatch.includes(p.number));
            const btn = document.createElement('button');
            btn.className = `h-10 rounded border text-[9px] font-black ${inField ? 'opacity-20 pointer-events-none' : inPool ? 'bg-blue-600 text-white' : 'border-slate-700 text-slate-400 hover:bg-slate-800'}`;
            btn.textContent = inField ? `#${p.number} (ON)` : inPool ? `#${p.number}` : `#${p.number} (SUB)`;
            btn.onclick = () => {
                if (inField) return;
                const subActiveEl = document.getElementById('sub-active-selection');
                if (subActiveEl) subActiveEl.classList.remove('hidden');
                const benchGrid = document.getElementById('bench-select-grid');
                if (benchGrid) {
                    benchGrid.innerHTML = '';
                    state.teams[teamKey].roster.forEach(benchP => {
                        if (state.teams[teamKey].inPlayPool.includes(benchP.number)) return;
                        const bBtn = document.createElement('button');
                        bBtn.className = `h-11 rounded border border-slate-700 text-[9px] font-black hover:bg-slate-800`;
                        bBtn.textContent = `#${benchP.number}`;
                        bBtn.onclick = () => {
                            const idx = state.teams[teamKey].inPlayPool.indexOf(p.number);
                            if (idx > -1) state.teams[teamKey].inPlayPool[idx] = benchP.number;
                            state.log.unshift({ type: 'SUB', team: state.teams[teamKey].name, from: p.number, to: benchP.number, time: formatTime(state.matchTime), turn: state.turn });
                            closeSubModal(); updateUI(); updateLogUI();
                        };
                        benchGrid.appendChild(bBtn);
                    });
                }
            };
            grid.appendChild(btn);
        });
    };
    populate('A', gridA); populate('B', gridB);
}

function openFoulModal() { document.getElementById('foul-modal').classList.remove('hidden'); state.foulSelection = { team: null, player: null, type: null }; selectFoulTeam('A'); }
function closeFoulModal() { document.getElementById('foul-modal').classList.add('hidden'); }

function selectFoulTeam(t) {
    state.foulSelection.team = t;
    const g = document.getElementById('foul-player-grid'); if(!g) return; g.innerHTML = '';
    state.teams[t].roster.forEach(p => {
        const b = document.createElement('button'); b.className = "h-9 border border-slate-700 rounded font-bold text-[10px] text-slate-300"; b.textContent = `#${p.number}`;
        b.onclick = () => { state.foulSelection.player = p.number; Array.from(g.children).forEach(x => x.classList.remove('bg-blue-600')); b.classList.add('bg-blue-600'); };
        g.appendChild(b);
    });
    const tg = document.getElementById('foul-type-grid'); tg.innerHTML = '';
    FOUL_TYPES.forEach(tp => {
        const b = document.createElement('button'); b.className = "h-10 border border-slate-700 rounded text-[9px] font-black text-slate-400 hover:bg-rose-600 transition-colors"; b.textContent = tp;
        b.onclick = () => { state.foulSelection.type = tp; Array.from(tg.children).forEach(x => x.classList.remove('bg-rose-600')); b.classList.add('bg-rose-600'); };
        tg.appendChild(b);
    });
}

function submitFoul() {
    const { team, player, type } = state.foulSelection; if (!player || !type) return;
    state.teams[team].fouls++;
    state.log.unshift({ type: 'FOUL', team: state.teams[team].name, player, foulType: type, time: formatTime(state.matchTime), turn: state.turn });
    updateUI(); updateLogUI(); closeFoulModal();
}

function requestControlAction(type) { state.controlAction = type; document.getElementById('justification-modal').classList.remove('hidden'); }
function cancelControlAction() { document.getElementById('justification-modal').classList.add('hidden'); }

/**
 * Enhanced Control Action Handler
 * Fixes: Turn ending logic, match termination logic, and stat finalization.
 */
function confirmControlAction() {
    const reason = document.getElementById('just-input').value.trim() || "Manual override";
    const type = state.controlAction;
    state.log.unshift({ type: 'CONTROL', action: type, reason, time: formatTime(state.matchTime), turn: state.turn });

    const { runnerTeam } = getRoles();

    if (type === 'END_TURN' || type === 'END_MATCH') {
        // Finalize running statistics for players currently in field
        state.teams[runnerTeam].activeBatch.forEach((num, idx) => {
            if (state.teams[runnerTeam].batchStatus[idx]) {
                if(!state.playerRunningStats[runnerTeam][num]) state.playerRunningStats[runnerTeam][num] = 0;
                state.playerRunningStats[runnerTeam][num] += state.runnerClocks[idx];
            }
        });
        
        const layer = document.getElementById('heatmap-layer');
        if (layer) layer.innerHTML = '';

        if (type === 'END_MATCH' || state.turn >= 4) {
            state.matchStatus = 'ENDED';
            showMatchSummaryModal(); 
            cancelControlAction();
            updateUI();
            return;
        }

        pauseMatch();
        if (state.turn < 4) {
            state.turn++; 
            state.matchTime = 0; 
            state.bufferTime = 0; 
            state.isBufferActive = false;
            state.runnerClocks = [0, 0, 0]; 
            state.focusRunnerIdx = 0; 
            state.manualRoleOverride = null;
            
            // Auto-initialize first batch for the new runner team
            const nr = getRoles().runnerTeam;
            state.teams[nr].activeBatch = state.teams[nr].inPlayPool.slice(0, 3);
            state.teams[nr].batchStatus = [true, true, true];
        } else {
            state.matchStatus = 'ENDED'; 
            showMatchSummaryModal();
        }
    } else if (type === 'RESET_MATCH') {
        location.reload();
    } else if (type === 'RESET_TURN') {
        state.matchTime = 0; 
        state.runnerClocks = [0,0,0]; 
        pauseMatch();
    } else if (type === 'PAUSE') {
        pauseMatch();
    }
    cancelControlAction(); 
    updateUI(); 
    updateLogUI();
}

function showMatchSummaryModal() {
    const modal = document.createElement('div');
    modal.className = "fixed inset-0 bg-black/95 z-[999] flex items-center justify-center p-6 backdrop-blur-md";
    
    const win = state.teams.A.score > state.teams.B.score ? state.teams.A.name : 
                state.teams.B.score > state.teams.A.score ? state.teams.B.name : "Draw";
    
    modal.innerHTML = `
        <div class="bg-white text-black w-full max-w-xl rounded-[40px] shadow-2xl overflow-hidden animate-in zoom-in duration-300">
            <div class="bg-slate-900 p-8 text-center border-b-[8px] border-amber-500">
                <h2 class="text-amber-500 font-black uppercase text-2xl tracking-[0.2em]">Match Complete</h2>
                <p class="text-slate-400 text-xs font-bold mt-2 uppercase">Official Record Finalized</p>
            </div>
            <div class="p-10 space-y-10">
                <div class="flex justify-between items-center px-6">
                    <div class="text-center flex-1">
                        <div class="text-[10px] font-black text-slate-400 uppercase mb-2">${state.teams.A.name}</div>
                        <div class="text-6xl font-black">${state.teams.A.score}</div>
                    </div>
                    <div class="text-3xl font-black text-slate-200 italic mx-8">VS</div>
                    <div class="text-center flex-1">
                        <div class="text-[10px] font-black text-slate-400 uppercase mb-2">${state.teams.B.name}</div>
                        <div class="text-6xl font-black">${state.teams.B.score}</div>
                    </div>
                </div>
                
                <div class="bg-slate-50 p-6 rounded-3xl text-center border-2 border-slate-100">
                    <span class="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">Result</span>
                    <span class="text-2xl font-black uppercase">${win === "Draw" ? "Match Drawn" : win + " Wins"}</span>
                </div>

                <div class="grid grid-cols-2 gap-4">
                    <button onclick="downloadCSV()" class="flex flex-col items-center justify-center py-6 bg-slate-900 text-white rounded-[30px] hover:bg-slate-800 transition-all group">
                        <i data-lucide="download" class="w-8 h-8 mb-2 text-amber-500 group-hover:scale-110 transition-transform"></i>
                        <span class="text-[10px] font-black uppercase tracking-widest">Download Report</span>
                    </button>
                    <button onclick="downloadHeatmapReport()" class="flex flex-col items-center justify-center py-6 bg-slate-100 text-slate-900 rounded-[30px] hover:bg-slate-200 transition-all group border border-slate-200">
                        <i data-lucide="map-pin" class="w-8 h-8 mb-2 text-rose-500 group-hover:scale-110 transition-transform"></i>
                        <span class="text-[10px] font-black uppercase tracking-widest">Heatmap Data</span>
                    </button>
                </div>
                <button onclick="goToScoresheet()" class="w-full py-5 bg-amber-500 text-black rounded-[30px] hover:bg-amber-400 transition-all group flex items-center justify-center gap-3">
                    <i data-lucide="file-text" class="w-5 h-5 group-hover:scale-110 transition-transform"></i>
                    <span class="text-[10px] font-black uppercase tracking-widest">Generate Official Scoresheet</span>
                </button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    lucide.createIcons();
}

function downloadHeatmapReport() {
    let csv = "Time,Turn,Jersey,X_Percent,Y_Percent\n";
    for (let t = 1; t <= 4; t++) {
        state.heatmaps[t].forEach(p => {
            csv += `${formatTime(state.matchTime)},${t},${p.jersey},${p.x.toFixed(2)},${p.y.toFixed(2)}\n`;
        });
    }
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const filename = `${state.teams.A.name} vs ${state.teams.B.name} Heatmap Report.csv`;
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
}

function openTagModal() {
    const { chaserTeam, runnerTeam } = getRoles();
    const modal = document.getElementById('tag-modal'); if (!modal) return;
    const cGrid = document.getElementById('chaser-select-grid');
    const rGrid = document.getElementById('runner-select-grid');
    const mGrid = document.getElementById('method-select-grid');
    cGrid.innerHTML = ''; rGrid.innerHTML = ''; mGrid.innerHTML = '';
    
    state.teams[chaserTeam].inPlayPool.forEach(p => {
        cGrid.innerHTML += `<label class="cursor-pointer"><input type="radio" name="sel-chaser" value="${p}" class="sr-only peer"><div class="h-10 flex items-center justify-center rounded border border-slate-700 peer-checked:bg-red-600 font-black text-xs text-white">#${p}</div></label>`;
    });
    state.teams[runnerTeam].activeBatch.forEach((p, i) => {
        if (!state.teams[runnerTeam].batchStatus[i]) return;
        rGrid.innerHTML += `<label class="cursor-pointer"><input type="radio" name="sel-runner" value="${p}" ${i === state.focusRunnerIdx ? 'checked' : ''} class="sr-only peer"><div class="h-12 flex items-center justify-between px-4 rounded border border-slate-700 peer-checked:bg-blue-600 font-bold text-white"><span>#${p}</span></div></label>`;
    });
    METHODS.forEach(m => {
        mGrid.innerHTML += `<label class="cursor-pointer"><input type="radio" name="sel-method" value="${m}" class="sr-only peer"><div class="h-12 flex items-center justify-center rounded border border-slate-700 peer-checked:bg-slate-700 font-black text-[10px] uppercase text-white">${m}</div></label>`;
    });
    modal.classList.remove('hidden');
}

function closeTagModal() { 
    document.getElementById('tag-modal').classList.add('hidden'); 
    state.pendingCoords = null; 
}

window.submitTag = async function() {
    const mEl = document.querySelector('input[name="sel-method"]:checked');
    const cEl = document.querySelector('input[name="sel-chaser"]:checked');
    const rEl = document.querySelector('input[name="sel-runner"]:checked');
    
    if (mEl && rEl) {
        const { chaserTeam, runnerTeam } = getRoles();
        const runnerNum = rEl.value;
        const chaserNum = cEl ? cEl.value : null;

        try {
            await fetch(`${API_BASE}/matches/${MATCH_ID}/events`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    match_id: MATCH_ID, turn_no: state.turn, team_id: state.teams[chaserTeam].id,
                    actor_player_id: getPlayerId(chaserTeam, chaserNum),
                    victim_player_id: getPlayerId(runnerTeam, runnerNum),
                    event_type: 'OUT', method: mEl.value,
                    time_offset: state.matchTime, total_match_time: state.totalMatchTime,
                    x_coord: state.pendingCoords?.x || 0, y_coord: state.pendingCoords?.y || 0
                })
            });
        } catch (err) { console.error(err); }

        state.teams[chaserTeam].score++;
        state.teams[chaserTeam].turnScores[state.turn]++;
        
        state.log.unshift({ type: 'OUT', team: state.teams[chaserTeam].name, chaser: chaserNum, runner: runnerNum, method: mEl.value, time: formatTime(state.matchTime), turn: state.turn });

        const team = state.teams[runnerTeam];
        const remIdx = team.activeBatch.findIndex(p => p == runnerNum);

        if (remIdx !== -1) {
            if(!state.playerRunningStats[runnerTeam][runnerNum]) state.playerRunningStats[runnerTeam][runnerNum] = 0;
            state.playerRunningStats[runnerTeam][runnerNum] += state.runnerClocks[remIdx];
            
            team.batchStatus[remIdx] = false;
            state.runnerClocks[remIdx] = 0;
            state.isBufferActive = true;
            state.bufferTime = 0;
            if (team.batchStatus.every(s => !s)) handleBatchTransition(runnerTeam);
        }

        if (state.pendingCoords) {
            state.heatmaps[state.turn].push({ x: state.pendingCoords.x, y: state.pendingCoords.y, jersey: runnerNum });
            state.pendingCoords = null; 
            renderHeatmapForTurn();
        }

        updateLogUI(); updateUI(); closeTagModal();
    }
}

function handleBatchTransition(teamKey) {
    const team = state.teams[teamKey];
    if (state.batchQueues[teamKey] && state.batchQueues[teamKey].length > 0) {
        team.activeBatch = state.batchQueues[teamKey].shift();
    } else {
        const pool = team.inPlayPool;
        const lastJersey = team.activeBatch[2];
        const lastIdx = pool.findIndex(num => num == lastJersey);
        const start = (lastIdx + 1) % pool.length;
        team.activeBatch = [pool[start], pool[(start + 1) % pool.length], pool[(start + 2) % pool.length]];
    }
    team.batchStatus = [true, true, true];
    state.runnerClocks = [0, 0, 0];
    state.focusRunnerIdx = 0;
}

function showLeaderboard() {
    const modal = document.createElement('div');
    modal.className = "fixed inset-0 bg-black/95 z-[500] flex items-center justify-center p-4 backdrop-blur-sm";
    const content = document.createElement('div');
    content.className = "bg-white text-black w-full max-w-md rounded-[40px] overflow-hidden shadow-2xl";
    
    let html = `<div class="bg-amber-500 p-8 flex justify-between items-center"><h2 class="text-black font-black uppercase text-sm tracking-widest">Pro Performance</h2><button id="cl" class="text-black/60"><i data-lucide="x" class="w-6 h-6"></i></button></div><div class="p-8 space-y-6">`;
    const { runnerTeam: currentDefending } = getRoles();

    ['A', 'B'].forEach(t => {
        const allPlayers = state.teams[t].roster.map(p => {
            const outs = state.playerStats[t][p.number] || 0;
            let seconds = state.playerRunningStats[t][p.number] || 0;
            if (t === currentDefending) {
                const activeIdx = state.teams[t].activeBatch.indexOf(p.number);
                if (activeIdx !== -1 && state.teams[t].batchStatus[activeIdx]) seconds += state.runnerClocks[activeIdx];
            }
            const total = (outs * 2) + Math.floor(seconds / 30) * 2;
            return { num: p.number, points: total, outs, seconds };
        }).sort((a,b) => b.points - a.points).slice(0, 5);

        html += `<div><h4 class="text-[10px] font-black text-slate-400 uppercase mb-4 border-b pb-2 tracking-widest">${state.teams[t].name}</h4>`;
        allPlayers.forEach(p => {
            html += `<div class="flex justify-between items-center py-3 border-b border-slate-50"><div class="flex flex-col"><span class="text-sm font-black text-slate-900">#${p.num}</span><span class="text-[8px] text-slate-400 font-bold uppercase">${p.outs} Tags | ${p.seconds}s Run</span></div><span class="text-lg font-black text-amber-500">${p.points} <span class="text-[8px] text-slate-300">PTS</span></span></div>`;
        });
        html += `</div>`;
    });
    html += `</div><div class="p-6"><button id="clb" class="w-full py-5 bg-slate-900 text-white font-black rounded-[20px] uppercase text-xs tracking-widest">Close Record</button></div>`;
    content.innerHTML = html; modal.appendChild(content); document.body.appendChild(modal); lucide.createIcons();
    const close = () => modal.remove(); document.getElementById('cl').onclick = close; document.getElementById('clb').onclick = close;
}

function toggleHistory() { document.getElementById('history-container').classList.toggle('translate-x-full'); }
function toggleDirs() { state.directionFlip = !state.directionFlip; renderChasers(); }

function renderChasers() {
    const layer = document.getElementById('chasers-layer'); if (!layer) return; layer.innerHTML = '';
    for (let i = 0; i < 8; i++) {
        const lane = document.createElement('div'); lane.className = 'relative h-full w-px bg-white/10 flex flex-col items-center justify-center';
        let isUp = i % 2 !== 0; if (state.directionFlip) isUp = !isUp;
        lane.innerHTML = `<div class="w-10 h-10 bg-red-600 border-2 border-red-400 rounded flex flex-col items-center justify-center z-20 ${isUp ? '-translate-y-12' : 'translate-y-12'} font-black text-[10px] text-white">#${i+1}<i data-lucide="${isUp?'arrow-up':'arrow-down'}" class="w-3 h-3"></i></div>`;
        layer.appendChild(lane);
    }
    lucide.createIcons();
}

function updateLogUI() {
    const log = document.getElementById('action-log'); if (!log) return; log.innerHTML = '';
    state.log.slice(0, 10).forEach(e => {
        const row = document.createElement('div'); row.className = "p-3 bg-slate-800/40 rounded border border-slate-800 text-[10px] mb-2";
        if (e.type === 'OUT') row.innerHTML = `<div class="flex justify-between mb-1"><span class="text-slate-500 font-mono">${e.time}</span><span class="text-red-500 font-black">OUT</span></div><div class="text-slate-300">#${e.chaser} tags #${e.runner} (${e.method})</div>`;
        else if (e.type === 'SUB') row.innerHTML = `<div class="flex justify-between mb-1"><span class="text-slate-500 font-mono">${e.time}</span><span class="text-blue-400 font-black">SUB</span></div><div class="text-slate-300">#${e.from} OUT ➔ #${e.to} IN (${e.team})</div>`;
        else if (e.type === 'CONTROL') row.innerHTML = `<div class="flex justify-between mb-1"><span class="text-slate-500 font-mono">${e.time}</span><span class="text-amber-500 font-black">SYSTEM</span></div><div class="text-slate-400">${e.reason}</div>`;
        else row.innerHTML = `<div class="flex justify-between mb-1"><span class="text-slate-500 font-mono">${e.time}</span><span class="text-rose-500 font-black">${e.type}</span></div><div class="text-slate-300">#${e.player || ''} ${e.foulType || ''}</div>`;
        log.appendChild(row);
    });
}

function renderBatchEditor() {
    const { runnerTeam } = getRoles();
    const grid = document.getElementById('active-batch-edit-grid'); if (!grid) return; grid.innerHTML = '';
    state.teams[runnerTeam].activeBatch.forEach((p, idx) => {
        if (!state.teams[runnerTeam].batchStatus[idx]) return;
        const btn = document.createElement('button'); 
        btn.className = "h-10 border-2 border-blue-600 bg-blue-600/10 text-blue-400 rounded text-[10px] font-black hover:bg-blue-600 hover:text-white transition-all"; 
        btn.textContent = `#${p}`;
        btn.onclick = () => cyclePlayerAtPosition(runnerTeam, idx);
        grid.appendChild(btn);
    });
}

function toggleHeatmap() {
    const layer = document.getElementById('heatmap-layer'); if (!layer) return;
    const btn = document.getElementById('btn-heatmap');
    const isHidden = layer.classList.contains('hidden');
    if (isHidden) { 
        renderHeatmapForTurn(); layer.classList.remove('hidden'); 
        if(btn) btn.textContent = "Heatmap: On";
    } else { 
        layer.classList.add('hidden'); 
        if(btn) btn.textContent = "Heatmap: Off";
    }
}

function downloadCSV() {
    let csv = "Time,Turn,Event,Team,Detail\n";
    state.log.forEach(e => csv += `${e.time},${e.turn},${e.type},${e.team || ''},${e.reason || (e.chaser ? '#'+e.chaser+' tags #'+e.runner : '')}\n`);
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const filename = `${state.teams.A.name} vs ${state.teams.B.name} Match Report.csv`;
    const a = document.createElement('a'); a.href = url; a.download = filename; a.click();
}

function goToScoresheet() {
    const matchData = { 
        matchId: MATCH_ID, // Fixed ReferenceError: used MATCH_ID constant
        teams: state.teams, 
        log: state.log, 
        totalTime: state.totalMatchTime, 
        heatmaps: state.heatmaps, 
        playerRunningStats: state.playerRunningStats, 
        playerStats: state.playerStats 
    };
    localStorage.setItem('khokho_last_match', JSON.stringify(matchData));
    window.location.href = `scoresheet.html?matchId=${MATCH_ID}`;
}

function renderHeatmapForTurn() {
    const layer = document.getElementById('heatmap-layer'); if (!layer) return;
    layer.innerHTML = '';
    state.heatmaps[state.turn].forEach(point => {
        const dot = document.createElement('div');
        dot.className = "absolute w-7 h-7 bg-yellow-500 text-black text-[10px] font-black rounded-full flex items-center justify-center -translate-x-1/2 -translate-y-1/2 shadow-2xl border-2 border-white z-[60]";
        dot.style.left = `${point.x}%`;
        dot.style.top = `${point.y}%`;
        dot.textContent = point.jersey;
        layer.appendChild(dot);
    });
}

const groundC = document.getElementById('ground-container');
if (groundC) {
    groundC.onclick = (e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        state.pendingCoords = { x: ((e.clientX - rect.left) / rect.width) * 100, y: ((e.clientY - rect.top) / rect.height) * 100 };
        
        if (state.matchStatus !== 'LIVE' || state.isBufferActive) {
            if (state.isBufferActive) openTagModal();
            return;
        }
        openTagModal();
    };
}

window.onload = init;