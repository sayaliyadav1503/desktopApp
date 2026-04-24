/**
 * Kho-Kho Pro - Official Scoresheet Dynamic Logic
 * Maps database records to the KKFI Standard Layout.
 */

const API_BASE = 'http://localhost:3000/api';
const params = new URLSearchParams(window.location.search);
const matchId = params.get("matchId") || 1;

// Symbol mapping for KKFI standards
const symMap = { 
    "Simple Touch": "S", 
    "Sudden Attack": "SA", 
    "Pole Dive": "P", 
    "Out of Field": "O", 
    "Technical Out": "T",
    "Dive": "D",
    "Tap": "S"
};

/**
 * Converts seconds to MM:SS format
 */
function secondsToTime(totalSec) {
    if (totalSec === undefined || totalSec === null || totalSec < 0) return '-';
    if (totalSec === 0) return '00:00';
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

/**
 * Main Loader Function
 */
async function loadScoresheet() {
    try {
        // 1. Fetch Match Metadata & Roster
        const initRes = await fetch(`${API_BASE}/matches/${matchId}/init`);
        const initData = await initRes.json();

        // 2. Fetch Full Event History
        const reportRes = await fetch(`${API_BASE}/matches/${matchId}/report`);
        const rawEvents = await reportRes.json();
        const events = Array.isArray(rawEvents) ? rawEvents : [];

        if (!initData.match) {
            console.error("Match data missing from API response.");
            return;
        }

        const match = initData.match;

        // 3. Header & Metadata Rendering
        let tournamentDisplayName = match.tournament_name || match.name;
        if (!tournamentDisplayName && match.tournament_id) {
            try {
                const tourRes = await fetch(`${API_BASE}/tournaments/${match.tournament_id}`);
                const tourData = await tourRes.json();
                if (tourData && tourData.name) tournamentDisplayName = tourData.name;
            } catch (err) { console.warn("Tournament fetch failed."); }
        }
        
        const updateText = (id, text) => {
            const el = document.getElementById(id);
            if (el) el.innerText = (text || "").toUpperCase();
        };

        updateText('tournament-name', tournamentDisplayName || "OFFICIAL TOURNAMENT");
        updateText('match-venue', match.venue || match.city || `COURT ${match.court_no || 1}`);
        updateText('match-date', match.match_date || new Date().toLocaleDateString('en-GB'));
        updateText('team-a-name', match.team_a_name || "TEAM A");
        updateText('team-b-name', match.team_b_name || "TEAM B");

        if (document.getElementById('final-foul-a')) document.getElementById('final-foul-a').innerText = match.fouls_a || 0;
        if (document.getElementById('final-foul-b')) document.getElementById('final-foul-b').innerText = match.fouls_b || 0;

        // 4. Determine Chasing Order (Toss Logic)
        let turn1Chaser = 'A'; 
        if (match.toss_winner_id == match.team_a_id) {
            turn1Chaser = (match.toss_choice === 'Chase') ? 'A' : 'B';
        } else if (match.toss_winner_id == match.team_b_id) {
            turn1Chaser = (match.toss_choice === 'Chase') ? 'B' : 'A';
        }

        // 5. Initialize Statistics Tracking
        const stats = { A: {}, B: {} };
        const turnPoints = { A: { 1:0, 2:0, 3:0, 4:0 }, B: { 1:0, 2:0, 3:0, 4:0 } };
        const pointsLists = { A: [], B: [] }; // Chronological point log
        
        const allPlayers = [...(initData.players_a || []), ...(initData.players_b || [])];
        const findPlayer = (id) => allPlayers.find(p => p.id === id);

        const setupStats = (teamKey, players) => {
            if (!players) return;
            players.forEach(p => {
                stats[teamKey][p.kit_no] = { 
                    name: `${p.first_name} ${p.last_name}`, 
                    defense: { 1: 0, 2: 0, 3: 0, 4: 0 }, 
                    chase: { 1: 0, 2: 0, 3: 0, 4: 0 } 
                };
            });
        };
        setupStats('A', initData.players_a);
        setupStats('B', initData.players_b);

        // 6. Process Match Events
        let lastOutTimeByTurn = { 1: 0, 2: 0, 3: 0, 4: 0 };

        events.forEach(ev => {
            if (ev.event_type === 'OUT') {
                const turnNo = ev.turn_no;
                let chaserTeam = '';
                if (turnNo % 2 !== 0) {
                    chaserTeam = turn1Chaser;
                } else {
                    chaserTeam = (turn1Chaser === 'A' ? 'B' : 'A');
                }
                const runnerTeam = (chaserTeam === 'A' ? 'B' : 'A');
                
                const actor = findPlayer(ev.actor_player_id);
                const victim = findPlayer(ev.victim_player_id);

                const duration = ev.time_offset - lastOutTimeByTurn[turnNo];
                if (victim && stats[runnerTeam] && stats[runnerTeam][victim.kit_no]) {
                    stats[runnerTeam][victim.kit_no].defense[turnNo] = duration;
                }

                if (actor && stats[chaserTeam] && stats[chaserTeam][actor.kit_no]) {
                    stats[chaserTeam][actor.kit_no].chase[turnNo]++;
                }

                const pointEntry = {
                    def: victim ? victim.kit_no : '?',
                    att: actor ? actor.kit_no : '?',
                    clock: secondsToTime(ev.time_offset),
                    per: secondsToTime(duration),
                    sym: symMap[ev.method] || 'S'
                };
                pointsLists[chaserTeam].push(pointEntry);
                
                turnPoints[chaserTeam][turnNo]++;
                lastOutTimeByTurn[turnNo] = ev.time_offset;
            }
        });

        // 7. Render Roster Participation Tables
        const renderRoster = (teamKey, bodyId) => {
            const body = document.getElementById(bodyId);
            if (!body) return;
            body.innerHTML = '';
            const playerStats = stats[teamKey];
            
            Object.keys(playerStats).sort((a,b) => parseInt(a) - parseInt(b)).forEach(kit => {
                const p = playerStats[kit];
                let row = `<tr><td>${kit}</td><td class="text-left font-bold">${p.name}</td>`;
                for(let t=1; t<=4; t++) {
                    const val = p.defense[t];
                    row += `<td>${val > 0 ? secondsToTime(val) : ''}</td>`;
                }
                for(let t=1; t<=4; t++) {
                    const val = p.chase[t];
                    row += `<td class="font-black text-amber-600">${val > 0 ? val : ''}</td>`;
                }
                row += `</tr>`;
                body.innerHTML += row;
            });
        };
        renderRoster('A', 'roster-a-body');
        renderRoster('B', 'roster-b-body');

        // 8. Render Detailed Point Sequences
        const renderPointsDetail = (teamKey, bodyId) => {
            const body = document.getElementById(bodyId);
            if (!body) return;
            body.innerHTML = pointsLists[teamKey].map(p => `
                <tr>
                    <td class="font-bold">${p.def}</td>
                    <td>${p.att}</td>
                    <td class="font-mono text-[10px]">${p.clock}</td>
                    <td class="font-mono text-slate-400 text-[10px]">${p.per}</td>
                    <td class="font-black text-slate-900">${p.sym}</td>
                </tr>
            `).join('');
        };
        renderPointsDetail('A', 'points-a-body');
        renderPointsDetail('B', 'points-b-body');

        // 9. Calculate Final Scores & Winner
        const totalA = Object.values(turnPoints.A).reduce((a, b) => a + b, 0);
        const totalB = Object.values(turnPoints.B).reduce((a, b) => a + b, 0);
        
        for(let t=1; t<=4; t++) {
            if (document.getElementById(`score-a-${t}`)) document.getElementById(`score-a-${t}`).innerText = turnPoints.A[t];
            if (document.getElementById(`score-b-${t}`)) document.getElementById(`score-b-${t}`).innerText = turnPoints.B[t];
        }
        
        if (document.getElementById('total-a')) document.getElementById('total-a').innerText = totalA;
        if (document.getElementById('total-b')) document.getElementById('total-b').innerText = totalB;

        const winnerName = totalA > totalB ? (match.team_a_name || "TEAM A") : (totalB > totalA ? (match.team_b_name || "TEAM B") : "DRAW");
        const margin = Math.abs(totalA - totalB);
        
        if (document.getElementById('final-winner')) document.getElementById('final-winner').innerText = winnerName.toUpperCase();
        if (document.getElementById('win-margin')) document.getElementById('win-margin').innerText = margin > 0 ? `${margin} POINTS` : 'NO MARGIN';

    } catch (err) {
        console.error("Critical scoresheet rendering failure:", err);
    }
}

window.onload = loadScoresheet;