BEGIN TRANSACTION;
CREATE TABLE activity (       -- Training: BJJ / workout days, miles run
    day    TEXT NOT NULL,                     -- YYYY-MM-DD
    person TEXT NOT NULL,                     -- a name from the fitness_people setting
    kind   TEXT NOT NULL,                     -- bjj | workout | run
    amount REAL NOT NULL DEFAULT 1,           -- miles for run, 1 otherwise
    PRIMARY KEY (day, person, kind)
);
INSERT INTO "activity" VALUES('2026-12-29','Aidan','bjj',1.0);
INSERT INTO "activity" VALUES('2026-12-29','Aidan','run',1.0);
INSERT INTO "activity" VALUES('2026-12-30','Aidan','bjj',1.0);
INSERT INTO "activity" VALUES('2026-12-28','Aidan','bjj',1.0);
INSERT INTO "activity" VALUES('2026-12-30','Kaitlyn','workout',1.0);
INSERT INTO "activity" VALUES('2026-12-30','Kaitlyn','bjj',1.0);
INSERT INTO "activity" VALUES('2026-12-29','Kaitlyn','bjj',1.0);
INSERT INTO "activity" VALUES('2026-12-29','Kaitlyn','workout',1.0);
INSERT INTO "activity" VALUES('2026-12-28','Kaitlyn','bjj',1.0);
INSERT INTO "activity" VALUES('2026-12-28','Kaitlyn','workout',1.0);
CREATE TABLE items (
    id         INTEGER PRIMARY KEY,
    list       TEXT NOT NULL,
    text       TEXT NOT NULL,
    done       INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    done_at    TEXT
);
INSERT INTO "items" VALUES(19,'todo','Feature to always update new recipes',0,'2026-11-19 21:34:05',NULL);
INSERT INTO "items" VALUES(26,'todo','Buy unity ceremony and vow books',0,'2026-12-03 09:58:06',NULL);
INSERT INTO "items" VALUES(29,'todo','Buy dress for Abby’s wedding',0,'2026-12-03 10:00:49',NULL);
INSERT INTO "items" VALUES(31,'todo','Add Jake to men’s warehouse',0,'2026-12-14 08:35:22',NULL);
INSERT INTO "items" VALUES(32,'todo','Finish mountain video',0,'2027-01-01 15:04:18',NULL);
CREATE TABLE meals (
    day      TEXT PRIMARY KEY,          -- YYYY-MM-DD
    name     TEXT NOT NULL,
    prep_min INTEGER,
    cook_min INTEGER,
    url      TEXT,
    recipe   TEXT
, recipe_id TEXT, sides TEXT);
INSERT INTO "meals" VALUES('2026-11-17','Sloppy joes & roasted potatoes',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "meals" VALUES('2026-11-16','Egg Roll in a Bowl',NULL,NULL,NULL,NULL,'egg-roll-in-a-bowl','[]');
INSERT INTO "meals" VALUES('2026-11-18','French Onion Chicken',NULL,NULL,NULL,NULL,'french-onion-chicken','[]');
INSERT INTO "meals" VALUES('2026-11-19','Honey Glazed Salmon',NULL,NULL,NULL,NULL,'honey-glazed-salmon','[]');
INSERT INTO "meals" VALUES('2026-11-21','Eating out',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-11-22','Dinner at the McKeithan’s',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-11-20','Tomato soup',NULL,NULL,NULL,NULL,'tomato-soup','[]');
INSERT INTO "meals" VALUES('2026-11-24','Chicken Crispy Rice',NULL,NULL,NULL,NULL,'chicken-crispy-rice','[]');
INSERT INTO "meals" VALUES('2026-11-25','Brunswick Stew',NULL,NULL,NULL,NULL,'brunswick-stew','[]');
INSERT INTO "meals" VALUES('2026-11-23','Chicken Alfredo',NULL,NULL,NULL,NULL,'chicken-alfredo','[]');
INSERT INTO "meals" VALUES('2026-11-26','Thanksgiving',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-11-27','Mountain trip',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-11-28','Mountain trip',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-11-29','Steak, okra, potatoes',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-11-30','Chicken Crispy Rice',NULL,NULL,NULL,NULL,'chicken-crispy-rice','[]');
INSERT INTO "meals" VALUES('2026-12-01','French Onion Chicken',NULL,NULL,NULL,NULL,'french-onion-chicken','[]');
INSERT INTO "meals" VALUES('2026-12-03','French Onion Chicken',NULL,NULL,NULL,NULL,'french-onion-chicken','[]');
INSERT INTO "meals" VALUES('2026-12-05','Chicken dumplings',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-12-04','Texas Roadhouse',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-12-06','Dinner at McKeithans',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-12-10','Honey Garlic Chicken',NULL,NULL,NULL,NULL,'honey-garlic-chicken','[]');
INSERT INTO "meals" VALUES('2026-12-08','Sweet potato taco bowls',NULL,NULL,NULL,NULL,'sweet-potato-taco-bowls','[]');
INSERT INTO "meals" VALUES('2026-12-07','Chicken ACP',NULL,NULL,NULL,NULL,'chicken-acp','[]');
INSERT INTO "meals" VALUES('2026-12-09','Burger Bowls',NULL,NULL,NULL,NULL,'burger-bowls','[]');
INSERT INTO "meals" VALUES('2026-12-11','Chicken ACP',NULL,NULL,NULL,NULL,'chicken-acp','[]');
INSERT INTO "meals" VALUES('2026-12-13','Dinner at McKeithans',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-12-12','Mississippi pot roast w rice (chicken)',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-12-17','Chicken Crispy Rice',NULL,NULL,NULL,NULL,'chicken-crispy-rice','[]');
INSERT INTO "meals" VALUES('2026-12-14','Breaded chicken tenders, okra, potatoes, homemade ranch',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-12-15','Egg Roll in a Bowl',NULL,NULL,NULL,NULL,'egg-roll-in-a-bowl','[]');
INSERT INTO "meals" VALUES('2026-12-16','Honey Garlic Chicken',NULL,NULL,NULL,NULL,'honey-garlic-chicken','[]');
INSERT INTO "meals" VALUES('2026-12-18','Chicken, mashed potatoes, sauce, green beans',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-12-19','Cheeseburger Sliders',NULL,NULL,NULL,NULL,'cheeseburger-sliders','[]');
INSERT INTO "meals" VALUES('2026-12-20','Dinner w McKeithans',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-12-22','Salisbury steak meatballs',NULL,NULL,NULL,NULL,'salisbury-steak-meatballs','[]');
INSERT INTO "meals" VALUES('2026-12-24','Christmas Eve at McKeithans',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-12-25','Christmas dinner',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-12-26','Spinach Bacon Orzo',NULL,NULL,NULL,NULL,'spinach-bacon-orzo','[]');
INSERT INTO "meals" VALUES('2026-12-21','Crockpot chicken pot pie',NULL,NULL,NULL,NULL,'crockpot-chicken-pot-pie','[]');
INSERT INTO "meals" VALUES('2026-12-23','Slow cooker marry me chicken',NULL,NULL,NULL,NULL,'slow-cooker-marry-me-chicken','[]');
INSERT INTO "meals" VALUES('2026-12-28','Homemade Hamburger Helper',NULL,NULL,NULL,NULL,'homemade-hamburger-helper','[]');
INSERT INTO "meals" VALUES('2027-01-01','New Year’s Dinner',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-12-29','Chicken & Gravy',NULL,NULL,NULL,NULL,'chicken-gravy','[]');
INSERT INTO "meals" VALUES('2026-12-31','New Year’s Eve dinner - ordering pizza',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2027-01-02','Texas Roadhouse',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2027-01-03','Dinner at McKeithans',NULL,NULL,NULL,NULL,NULL,'[]');
INSERT INTO "meals" VALUES('2026-12-30','Chicken & Gravy',NULL,NULL,NULL,NULL,'chicken-gravy','[]');
CREATE TABLE notes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    title      TEXT NOT NULL DEFAULT '',
    body       TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
INSERT INTO "settings" VALUES('night_enabled','1');
INSERT INTO "settings" VALUES('night_start','21:10');
INSERT INTO "settings" VALUES('night_end','07:00');
INSERT INTO "settings" VALUES('slideshow_enabled','1');
INSERT INTO "settings" VALUES('slideshow_secs','5');
INSERT INTO "settings" VALUES('slideshow_collage','1');
INSERT INTO "settings" VALUES('slideshow_weather','1');
INSERT INTO "settings" VALUES('notes_enabled','1');
INSERT INTO "settings" VALUES('theme','light');
INSERT INTO "settings" VALUES('home_layout','calendar');
INSERT INTO "settings" VALUES('slideshow_idle_min','5');
INSERT INTO "settings" VALUES('fitness_enabled','1');
INSERT INTO "settings" VALUES('fitness_people','[{"name":"Aidan","color":"#5b9cf5","bjj":4,"workout":4,"miles":5},{"name":"Kaitlyn","color":"#f06595","bjj":3,"workout":3,"miles":3}]');
CREATE INDEX items_list ON items(list);
DELETE FROM "sqlite_sequence";
COMMIT;
