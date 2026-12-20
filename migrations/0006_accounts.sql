ALTER TABLE boards ADD COLUMN updated_at INTEGER;
UPDATE boards SET updated_at=created;
CREATE TABLE board_members (
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('editor','viewer')),
  joined_at INTEGER NOT NULL,
  last_opened_at INTEGER NOT NULL,
  PRIMARY KEY(board_id,user_id)
);
CREATE INDEX member_directory ON board_members(user_id,last_opened_at);
