const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const path = require('path');

const app = express();
const port = 3000;

// 1. MIDDLEWARE
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Serve frontend files from the "public" folder
app.use(express.static(path.join(__dirname, 'public')));

// 2. DATABASE CONNECTION
const db = new sqlite3.Database('./khokho.db', (err) => {
    if (err) {
        console.error('Database opening error:', err.message);
    } else {
        console.log('Connected to the Kho Kho SQLite database.');
        initializeDatabase();
    }
});

// 3. DATABASE INITIALIZATION & MIGRATION
function initializeDatabase() {
    db.serialize(() => {
        // --- Core Table Creation ---
        
        // Tournaments Table
        db.run(`CREATE TABLE IF NOT EXISTS tournaments (
            id INTEGER PRIMARY KEY AUTOINCREMENT, 
            name TEXT NOT NULL, 
            status TEXT DEFAULT 'Scheduled', 
            level TEXT,
            start_date DATE, end_date DATE, 
            country TEXT, state TEXT, city TEXT, venue TEXT, 
            section TEXT, gender TEXT, format TEXT, 
            max_time_per_turn INTEGER DEFAULT 540, 
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);

        // Teams Table
        db.run(`CREATE TABLE IF NOT EXISTS teams (
            id INTEGER PRIMARY KEY AUTOINCREMENT, 
            name TEXT NOT NULL, 
            short_name TEXT NOT NULL, 
            color_code TEXT, 
            level TEXT,
            country TEXT, state TEXT, city TEXT, 
            gender TEXT, section TEXT, 
            logo_url TEXT, 
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);

        // Personnel Table (Coaches, Managers, Officials)
        db.run(`CREATE TABLE IF NOT EXISTS personnel (
            id INTEGER PRIMARY KEY AUTOINCREMENT, 
            first_name TEXT NOT NULL, 
            last_name TEXT NOT NULL, 
            email TEXT UNIQUE, 
            mobile_number TEXT, 
            gender TEXT, 
            role TEXT, 
            country TEXT, state TEXT, city TEXT, 
            status TEXT DEFAULT 'Available', 
            assigned_team_id INTEGER,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (assigned_team_id) REFERENCES teams(id)
        )`);

        // Players Table
        db.run(`CREATE TABLE IF NOT EXISTS players (
            id INTEGER PRIMARY KEY AUTOINCREMENT, 
            team_id INTEGER NOT NULL, 
            kit_no INTEGER NOT NULL, 
            first_name TEXT NOT NULL, 
            last_name TEXT NOT NULL, 
            position TEXT, 
            age INTEGER,
            height TEXT,
            is_active BOOLEAN DEFAULT 1, 
            FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
            UNIQUE(team_id, kit_no)
        )`);

        // Matches Table
        db.run(`CREATE TABLE IF NOT EXISTS matches (
            id INTEGER PRIMARY KEY AUTOINCREMENT, 
            tournament_id INTEGER NOT NULL, 
            team_a_id INTEGER NOT NULL, 
            team_b_id INTEGER NOT NULL, 
            match_no TEXT, court_no TEXT, 
            match_date DATE, match_time TIME, 
            status TEXT DEFAULT 'Scheduled', 
            toss_winner_id INTEGER, toss_choice TEXT,
            current_turn INTEGER DEFAULT 1,
            score_a INTEGER DEFAULT 0, score_b INTEGER DEFAULT 0, 
            fouls_a INTEGER DEFAULT 0, fouls_b INTEGER DEFAULT 0,
            winner_team_id INTEGER,
            remarks TEXT,
            FOREIGN KEY (tournament_id) REFERENCES tournaments(id) ON DELETE CASCADE,
            FOREIGN KEY (team_a_id) REFERENCES teams(id),
            FOREIGN KEY (team_b_id) REFERENCES teams(id)
        )`);

        // Match Events Table
        db.run(`CREATE TABLE IF NOT EXISTS match_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT, 
            match_id INTEGER NOT NULL, 
            turn_no INTEGER NOT NULL, 
            team_id INTEGER, 
            actor_player_id INTEGER, 
            victim_player_id INTEGER, 
            event_type TEXT, 
            method TEXT, 
            time_offset INTEGER, 
            total_match_time INTEGER, 
            x_coord REAL DEFAULT 0, y_coord REAL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
        )`);

        // Activity Log
        db.run(`CREATE TABLE IF NOT EXISTS activity_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT, 
            event_type TEXT, 
            description TEXT, 
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);

        // Match State Table
        db.run(`CREATE TABLE IF NOT EXISTS match_state (
            match_id INTEGER PRIMARY KEY,
            match_time INTEGER DEFAULT 0,
            total_match_time INTEGER DEFAULT 0,
            turn INTEGER DEFAULT 1,
            score_a INTEGER DEFAULT 0,
            score_b INTEGER DEFAULT 0,
            fouls_a INTEGER DEFAULT 0,
            fouls_b INTEGER DEFAULT 0,
            active_batch_a TEXT, 
            active_batch_b TEXT,
            FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
        )`);

        // --- Migration Check: Robustly add columns for compatibility ---
        const migrations = [
            { table: 'teams', column: 'level', type: 'TEXT' },
            { table: 'teams', column: 'country', type: 'TEXT' },
            { table: 'tournaments', column: 'level', type: 'TEXT' },
            { table: 'tournaments', column: 'country', type: 'TEXT' },
            { table: 'personnel', column: 'country', type: 'TEXT' },
            { table: 'personnel', column: 'state', type: 'TEXT' },
            { table: 'personnel', column: 'city', type: 'TEXT' },
            { table: 'personnel', column: 'gender', type: 'TEXT' }
        ];

        migrations.forEach(m => {
            db.run(`ALTER TABLE ${m.table} ADD COLUMN ${m.column} ${m.type}`, (err) => {
                // If it fails because column exists, it's fine.
            });
        });

        console.log('Database schema validated and migrations applied.');
    });
}

// 4. API ENDPOINTS

// Dashboard Stats
app.get('/api/dashboard/stats', (req, res) => {
    const sql = `
        SELECT 
            (SELECT count(*) FROM tournaments) as tournaments,
            (SELECT count(*) FROM tournaments WHERE status='Live') as liveTournaments,
            (SELECT count(*) FROM teams) as teams,
            (SELECT count(*) FROM personnel WHERE role IN ('Coach', 'Manager', 'Staff', 'Physio')) as staffs,
            (SELECT count(*) FROM personnel WHERE role IN ('Referee', 'Umpire', 'Scorer')) as officials
    `;
    db.get(sql, [], (err, row) => {
        if (err) return res.status(400).json({ error: err.message });
        res.json(row || { tournaments:0, liveTournaments:0, teams:0, staffs:0, officials:0 });
    });
});

// Activity Log
app.get('/api/activity', (req, res) => {
    db.all("SELECT * FROM activity_log ORDER BY created_at DESC LIMIT 10", [], (err, rows) => {
        if (err) return res.status(400).json({ error: err.message });
        res.json(rows);
    });
});

// Tournaments
app.get('/api/tournaments', (req, res) => {
    const search = req.query.search || '';
    const sql = `
        SELECT t.*,
        (SELECT COUNT(*) FROM matches m WHERE m.tournament_id = t.id) as match_count,
        (SELECT COUNT(*) FROM matches m WHERE m.tournament_id = t.id AND m.status = 'Completed') as completed_matches,
        (SELECT COUNT(DISTINCT team_id) FROM (
            SELECT team_a_id as team_id, tournament_id FROM matches
            UNION ALL
            SELECT team_b_id as team_id, tournament_id FROM matches
        ) as p WHERE p.tournament_id = t.id) as team_count
        FROM tournaments t 
        WHERE t.name LIKE ? 
        ORDER BY t.created_at DESC
    `;
    db.all(sql, [`%${search}%`], (err, rows) => {
        if (err) return res.status(400).json({ error: err.message });
        res.json(rows);
    });
});

app.get('/api/tournaments/:id', (req, res) => {
    db.get(`SELECT * FROM tournaments WHERE id = ?`, [req.params.id], (err, row) => {
        if (err) return res.status(400).json({ error: err.message });
        if (!row) return res.status(404).json({ error: "Tournament not found" });
        res.json(row);
    });
});

app.post('/api/tournaments', (req, res) => {
    const t = req.body;
    const sql = `INSERT INTO tournaments (name, level, start_date, end_date, country, state, city, venue, section, gender, format, max_time_per_turn) 
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    const params = [t.name, t.level, t.start_date, t.end_date, t.country, t.state, t.city, t.venue, t.section, t.gender, t.format, t.max_time || 540];
    db.run(sql, params, function(err) {
        if (err) return res.status(400).json({ error: err.message });
        db.run(`INSERT INTO activity_log (event_type, description) VALUES ('TOURNAMENT_CREATED', 'Tournament ${t.name} created.')`);
        res.json({ id: this.lastID });
    });
});

// Teams
app.get('/api/teams', (req, res) => {
    const search = req.query.search || '';
    const section = req.query.section;
    const gender = req.query.gender;
    const level = req.query.level;
    
    let sql = `SELECT * FROM teams WHERE (name LIKE ? OR short_name LIKE ?)`;
    let params = [`%${search}%`, `%${search}%`];
    
    if (section) { sql += ` AND section = ?`; params.push(section); }
    if (gender) { sql += ` AND gender = ?`; params.push(gender); }
    if (level) { sql += ` AND level = ?`; params.push(level); }

    db.all(sql, params, (err, rows) => {
        if (err) return res.status(400).json({ error: err.message });
        res.json(rows);
    });
});

app.post('/api/teams', (req, res) => {
    const t = req.body;
    const sql = `INSERT INTO teams (name, short_name, color_code, level, country, state, city, gender, section) 
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    const params = [
        t.name, 
        (t.short_name || '').toUpperCase().trim(), 
        t.color_code || '#2563eb', 
        (t.level || '').trim(), 
        t.country, 
        t.state, 
        t.city, 
        t.gender, 
        t.section
    ];

    db.run(sql, params, function(err) {
        if (err) return res.status(400).json({ error: err.message });
        const teamId = this.lastID;
        if (t.coach_id) {
            db.run(`UPDATE personnel SET assigned_team_id = ? WHERE id = ?`, [teamId, t.coach_id]);
        }
        db.run(`INSERT INTO activity_log (event_type, description) VALUES ('TEAM_ADDED', 'Team ${t.name} was registered.')`);
        res.json({ id: teamId, success: true });
    });
});

// Personnel
app.get('/api/personnel', (req, res) => {
    const role = req.query.role;
    let sql = `SELECT p.*, t.name as team_name FROM personnel p LEFT JOIN teams t ON p.assigned_team_id = t.id`;
    let params = [];
    if (role) { sql += ` WHERE p.role = ?`; params.push(role); }
    db.all(sql, params, (err, rows) => {
        if (err) return res.status(400).json({ error: err.message });
        res.json(rows);
    });
});

app.post('/api/personnel', (req, res) => {
    const p = req.body;
    const sql = `INSERT INTO personnel (first_name, last_name, email, mobile_number, gender, role, country, state, city, assigned_team_id) 
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    const params = [p.first_name, p.last_name, p.email, p.mobile_number, p.gender, p.role, p.country, p.state, p.city, p.assigned_team_id];
    db.run(sql, params, function(err) {
        if (err) return res.status(400).json({ error: err.message });
        res.json({ id: this.lastID });
    });
});

// Players Bulk Sync
app.post('/api/teams/:id/players-bulk', (req, res) => {
    const teamId = req.params.id;
    const players = req.body; 
    db.run(`DELETE FROM players WHERE team_id = ?`, [teamId], (err) => {
        if (err) return res.status(400).json({ error: err.message });
        const stmt = db.prepare(`INSERT OR IGNORE INTO players (team_id, kit_no, first_name, last_name, position, age, height) VALUES (?, ?, ?, ?, ?, ?, ?)`);
        players.forEach(p => {
            if (p.first_name && p.kit_no) stmt.run(teamId, p.kit_no, p.first_name, p.last_name, p.position, p.age, p.height);
        });
        stmt.finalize(() => res.json({ success: true }));
    });
});

// Matches
app.get('/api/matches', (req, res) => {
    const tid = req.query.tournament_id;
    const status = req.query.status;
    let sql = `SELECT m.*, tA.name as team_a_name, tB.name as team_b_name 
               FROM matches m 
               JOIN teams tA ON m.team_a_id = tA.id 
               JOIN teams tB ON m.team_b_id = tB.id`;
    let params = [];
    let filters = [];
    if (tid) { filters.push(`m.tournament_id = ?`); params.push(tid); }
    if (status) {
        const statusList = status.split(',');
        const placeholders = statusList.map(() => '?').join(',');
        filters.push(`m.status IN (${placeholders})`);
        params.push(...statusList);
    }
    if (filters.length > 0) sql += " WHERE " + filters.join(" AND ");
    sql += " ORDER BY m.match_date ASC, m.match_time ASC";

    db.all(sql, params, (err, rows) => {
        if (err) return res.status(400).json({ error: err.message });
        res.json(rows);
    });
});

app.post('/api/matches', (req, res) => {
    const m = req.body;
    const sql = `INSERT INTO matches (tournament_id, team_a_id, team_b_id, match_no, court_no, match_date, match_time, status) 
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
    db.run(sql, [m.tournament_id, m.team_a_id, m.team_b_id, m.match_no, m.court_no, m.match_date, m.match_time, m.status || 'Scheduled'], function(err) {
        if (err) return res.status(400).json({ error: err.message });
        db.run(`INSERT INTO activity_log (event_type, description) VALUES ('MATCH_SCHEDULED', 'Match #${m.match_no} scheduled.')`);
        res.json({ id: this.lastID, success: true });
    });
});

app.get('/api/matches/upcoming', (req, res) => {
    const sql = `SELECT m.*, tA.name as team_a, tB.name as team_b 
                 FROM matches m 
                 JOIN teams tA ON m.team_a_id = tA.id 
                 JOIN teams tB ON m.team_b_id = tB.id
                 WHERE m.status IN ('Scheduled', 'Live')
                 ORDER BY m.match_date ASC, m.match_time ASC LIMIT 5`;
    db.all(sql, [], (err, rows) => {
        if (err) return res.status(400).json({ error: err.message });
        res.json(rows);
    });
});

app.get('/api/matches/:id/init', (req, res) => {
    const matchId = req.params.id;
    const sql = `
        SELECT m.*, 
               tA.name as team_a_name, tA.color_code as team_a_color,
               tB.name as team_b_name, tB.color_code as team_b_color,
               t.max_time_per_turn
        FROM matches m
        JOIN teams tA ON m.team_a_id = tA.id
        JOIN teams tB ON m.team_b_id = tB.id
        JOIN tournaments t ON m.tournament_id = t.id
        WHERE m.id = ?
    `;
    db.get(sql, [matchId], (err, match) => {
        if (err || !match) return res.status(404).json({ error: "Match not found" });
        db.all(`SELECT * FROM players WHERE team_id IN (?, ?)`, [match.team_a_id, match.team_b_id], (err, players) => {
            db.get(`SELECT * FROM match_state WHERE match_id = ?`, [matchId], (err, state) => {
                res.json({
                    match,
                    players_a: (players || []).filter(p => p.team_id === match.team_a_id),
                    players_b: (players || []).filter(p => p.team_id === match.team_b_id),
                    saved_state: state || null
                });
            });
        });
    });
});

// Added match report endpoint for official scoresheet logic
app.get('/api/matches/:id/report', (req, res) => {
    const matchId = req.params.id;
    const sql = `SELECT * FROM match_events WHERE match_id = ? ORDER BY turn_no ASC, time_offset ASC`;
    db.all(sql, [matchId], (err, rows) => {
        if (err) return res.status(400).json({ error: err.message });
        res.json(rows || []);
    });
});

app.post('/api/matches/:id/state', (req, res) => {
    const matchId = req.params.id;
    const s = req.body;
    const sql = `
        INSERT INTO match_state (match_id, match_time, total_match_time, turn, score_a, score_b, fouls_a, fouls_b, active_batch_a, active_batch_b)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(match_id) DO UPDATE SET
            match_time=excluded.match_time, total_match_time=excluded.total_match_time, turn=excluded.turn,
            score_a=excluded.score_a, score_b=excluded.score_b, fouls_a=excluded.fouls_a, fouls_b=excluded.fouls_b,
            active_batch_a=excluded.active_batch_a, active_batch_b=excluded.active_batch_b
    `;
    db.run(sql, [matchId, s.matchTime, s.totalMatchTime, s.turn, s.score_a, s.score_b, s.fouls_a, s.fouls_b, s.activeBatchA, s.activeBatchB], (err) => {
        if (err) return res.status(400).json({ error: err.message });
        res.json({ success: true });
    });
});

app.post('/api/matches/:id/events', (req, res) => {
    const matchId = req.params.id;
    const e = req.body;
    const sql = `INSERT INTO match_events (match_id, turn_no, team_id, actor_player_id, victim_player_id, event_type, method, time_offset, total_match_time, x_coord, y_coord) 
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    db.run(sql, [matchId, e.turn_no, e.team_id, e.actor_player_id, e.victim_player_id, e.event_type, e.method, e.time_offset, e.total_match_time, e.x_coord, e.y_coord], function(err) {
        if (err) return res.status(400).json({ error: err.message });
        res.json({ success: true, event_id: this.lastID });
    });
});

app.patch('/api/matches/:id', (req, res) => {
    const matchId = req.params.id;
    const updates = req.body;
    const fields = Object.keys(updates).map(k => `${k} = ?`).join(', ');
    const values = [...Object.values(updates), matchId];
    db.run(`UPDATE matches SET ${fields} WHERE id = ?`, values, function(err) {
        if (err) return res.status(400).json({ error: err.message });
        res.json({ success: true });
    });
});

// 5. ROUTING & SERVING

// Automatic Redirect to Scorer with Match ID
app.get('/scorer.html', (req, res, next) => {
    if (!req.query.matchId) {
        db.get(`SELECT id FROM matches ORDER BY CASE WHEN status = 'Live' THEN 1 ELSE 2 END, id DESC LIMIT 1`, (err, row) => {
            if (row) return res.redirect(`/scorer.html?matchId=${row.id}`);
            next();
        });
    } else next();
});

// Automatic Redirect to Toss with Match ID
app.get('/match-toss.html', (req, res, next) => {
    if (!req.query.matchId) {
        db.get(`SELECT id FROM matches ORDER BY CASE WHEN status = 'Live' THEN 1 ELSE 2 END, id DESC LIMIT 1`, (err, row) => {
            if (row) return res.redirect(`/match-toss.html?matchId=${row.id}`);
            next();
        });
    } else next();
});

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(port, () => {
    console.log(`Kho Kho Pro Backend running at http://localhost:${port}`);
});