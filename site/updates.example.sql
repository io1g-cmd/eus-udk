-- site/updates.example.sql
-- News feed schema for the EUS marketing site (site/updates.php reads site/updates.sqlite).
--
-- The tracked site/updates.sqlite ships EMPTY (schema only) so this repo carries the
-- website itself, not our news data. To run your own copy, either:
--
--   sqlite3 site/updates.sqlite < site/updates.example.sql   # start from this example
--   sqlite3 site/updates.sqlite                              # or open it empty and add rows
--
-- Body is plain text. Supported inline/block markup (see site/updates.php):
--   [label](https://…)                 -> inline link
--   ## Subhead / ### Subhead           -> section subheading
--   ![alt](src)                        -> figure image (src relative to the site root)
--   ![alt](concept|original|date)      -> figure with a collapsible "original build" shot
--   https://x.com/<user>/status/<id>   -> embedded tweet (a lone URL on its own line)
--   blank line                         -> paragraph break
--
-- `seal` is an optional single CJK glyph shown as a decorative mark on the item.

CREATE TABLE IF NOT EXISTS updates (
    id        INTEGER PRIMARY KEY,
    published TEXT NOT NULL,          -- ISO date, e.g. 2026-12-30
    title     TEXT NOT NULL,
    body      TEXT NOT NULL,
    seal      TEXT NOT NULL DEFAULT ''
);

-- One example row. Replace or delete freely; it is not our news data.
INSERT INTO updates (published, title, body, seal) VALUES (
    '2026-01-01',
    'Your first update',
    'Write the news here. A [link](https://example.com) becomes clickable, and a lone tweet URL on its own line embeds.\n\n## A subheading\n\n![Alt text](site/media/your-image.svg)\n\nhttps://x.com/myeuscom/status/0',
    '新'
);
