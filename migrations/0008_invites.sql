CREATE TABLE invitations (
  id TEXT PRIMARY KEY,
  board TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL,
  expires INTEGER NOT NULL,
  UNIQUE(board,email)
);
CREATE INDEX inbox ON invitations(email,expires);
CREATE TABLE recent_interviewers (
  owner TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  accepted INTEGER NOT NULL,
  PRIMARY KEY(owner,email)
);
