p = "backend/src/routes/auth.ts"
s = open(p).read()
dup = """import { AuthenticatedRequest, authenticateOptional } from '../middleware/auth';
import { logEvent } from '../utils/logger';
import { env } from '../config/env';

const router = Router();

// ... (existing routes)

"""
s = s.replace(dup, "", 1)
# add env import at top if not present
if "import { env } from '../config/env';" not in s:
    s = s.replace("import { logEvent } from '../utils/logger';\n", "import { logEvent } from '../utils/logger';\nimport { env } from '../config/env';\n", 1)
open(p, "w").write(s)
print("done")
