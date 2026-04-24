-- 1. TOURNAMENTS
CREATE TABLE tournaments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    status TEXT CHECK(status IN ('Live', 'Scheduled', 'Completed')) DEFAULT 'Scheduled',
    start_date DATE,
    end_date DATE,
    state TEXT,
    city TEXT,
    venue TEXT,
    section TEXT,        -- Senior, Junior, Sub-Junior
    gender TEXT,         -- Male, Female, Mixed
    format TEXT,         -- Knockout, League, Round Robin
    max_time_per_turn INTEGER DEFAULT 540, -- in seconds
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 2. TEAMS
CREATE TABLE teams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    short_name TEXT NOT NULL, 
    color_code TEXT,          
    state TEXT,
    city TEXT,
    gender TEXT,
    section TEXT,
    logo_url TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 3. PERSONNEL (OFFICIALS & STAFF)
CREATE TABLE personnel (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    email TEXT UNIQUE,
    mobile_number TEXT,
    gender TEXT,
    role TEXT, -- Organizer, Coach, Referee, Umpire, Scorer, Manager
    state TEXT,
    city TEXT,
    status TEXT DEFAULT 'Available',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 4. PLAYERS
CREATE TABLE players (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER NOT NULL,
    kit_no INTEGER NOT NULL,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    position TEXT,
    is_active BOOLEAN DEFAULT 1,
    FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
    UNIQUE(team_id, kit_no)
);

-- 5. MATCHES
CREATE TABLE matches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tournament_id INTEGER NOT NULL,
    team_a_id INTEGER NOT NULL,
    team_b_id INTEGER NOT NULL,
    match_no TEXT,
    court_no TEXT,
    match_date DATE,
    match_time TIME,
    status TEXT DEFAULT 'Scheduled',
    toss_winner_id INTEGER,
    toss_choice TEXT,
    current_turn INTEGER DEFAULT 1,
    score_a INTEGER DEFAULT 0,
    score_b INTEGER DEFAULT 0,
    fouls_a INTEGER DEFAULT 0,
    fouls_b INTEGER DEFAULT 0,
    winner_team_id INTEGER,
    remarks TEXT,
    FOREIGN KEY (tournament_id) REFERENCES tournaments(id) ON DELETE CASCADE,
    FOREIGN KEY (team_a_id) REFERENCES teams(id),
    FOREIGN KEY (team_b_id) REFERENCES teams(id)
);

-- 6. MATCH EVENTS
CREATE TABLE match_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id INTEGER NOT NULL,
    turn_no INTEGER NOT NULL,
    team_id INTEGER,
    actor_player_id INTEGER,
    victim_player_id INTEGER,
    event_type TEXT, -- OUT, FOUL, BONUS, TECHNICAL, BATCH_ENTRY
    method TEXT,
    time_offset INTEGER,
    total_match_time INTEGER,
    x_coord REAL DEFAULT 0,
    y_coord REAL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
);

-- 7. ACTIVITY LOG
CREATE TABLE activity_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT,
    description TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);