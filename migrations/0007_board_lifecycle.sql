ALTER TABLE boards ADD COLUMN lifecycle TEXT NOT NULL DEFAULT 'active'
  CHECK (lifecycle IN ('creating', 'active', 'claiming', 'deleting'));
ALTER TABLE boards ADD COLUMN attempted_at INTEGER NOT NULL DEFAULT 0;
CREATE INDEX boards_pending ON boards(attempted_at,created) WHERE lifecycle IN ('deleting','claiming');
