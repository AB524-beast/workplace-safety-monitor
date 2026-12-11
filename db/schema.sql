USE safety_monitor;

CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(64) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('admin', 'viewer') NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
);

CREATE TABLE IF NOT EXISTS devices (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  camera_id VARCHAR(100) NOT NULL UNIQUE,
  api_key_hash CHAR(64) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_seen DATETIME(3) NULL
);

CREATE TABLE IF NOT EXISTS events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  device_id BIGINT UNSIGNED NOT NULL,
  event_type ENUM('no_helmet', 'zone_intrusion', 'no_vest') NOT NULL,
  confidence FLOAT NOT NULL,
  bbox_json JSON NOT NULL,
  snapshot_path VARCHAR(255) NOT NULL,
  event_time DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_events_device FOREIGN KEY (device_id) REFERENCES devices(id),
  INDEX idx_events_time (event_time),
  INDEX idx_events_device_type (device_id, event_type)
);

CREATE TABLE IF NOT EXISTS embeddings (
  event_id BIGINT UNSIGNED PRIMARY KEY,
  vector BLOB NOT NULL,
  model VARCHAR(40) NOT NULL,
  CONSTRAINT fk_embeddings_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS audit_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NULL,
  action VARCHAR(64) NOT NULL,
  detail TEXT NOT NULL,
  ip VARCHAR(64) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users(id)
);
