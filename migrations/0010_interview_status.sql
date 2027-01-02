ALTER TABLE boards ADD COLUMN closed INTEGER CHECK (closed IN (0, 1));
