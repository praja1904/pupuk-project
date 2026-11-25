UPDATE users
SET password = crypt('admin123', gen_salt('bf', 12))
WHERE username = 'admin' AND password = 'admin123';

INSERT INTO users (username, password, role)
VALUES ('admin', crypt('admin123', gen_salt('bf', 12)), 'admin')
ON CONFLICT (username) DO NOTHING;
