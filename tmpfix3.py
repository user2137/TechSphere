p = "backend/src/routes/auth.ts"
s = open(p).read()
old = """router.get('/me', authenticateOptional, (req: AuthenticatedRequest, res) => {
  if (!req.user) {
    res.status(401).json({ authenticated: false });
    return;
  }

  // Safe diagnostics (never expose env values or tokens)
"""
new = """router.get('/me', authenticateOptional, (req: AuthenticatedRequest, res) => {
  if (!req.user) {
    res.status(401).json({ authenticated: false });
    return;
  }

  res.set('Cache-Control', 'no-store, private');

  // Safe diagnostics (never expose env values or tokens)
"""
assert old in s, "old not found"
s = s.replace(old, new, 1)
open(p, "w").write(s)
print("ok")
