CREATE TABLE otp_delivery (
  recipient TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  last_send INTEGER NOT NULL,
  sends INTEGER NOT NULL
);
CREATE INDEX otp_window ON otp_delivery(window_start);
