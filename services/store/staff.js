const crypto = require("node:crypto");
const rateLimit = require("express-rate-limit").rateLimit;
const {rateKey,networkIdentity,reserveCounter,releaseCounter}=require("./rate-policy");

module.exports = function registerStaff(app, { pool, cleanText, safeEqual, getStaff, verifyPassword, effectivePermissions, audit, requireAdmin, SESSION_COOKIE, requireOwner, publicStaff, ROLE_PERMISSIONS, validatePermissions, hashPassword, putStaff, removeStaff, requirePermission }) {
  // Credentials, invalidation and the matching audit row must commit together.
  async function saveStaffChange(actor, action, user, details={}, revoke=false) {
    const client=await pool.connect();
    try {
      await client.query("BEGIN");
      if(action==="staff.deleted") await removeStaff(user.id,client);
      else await putStaff(user,client);
      if(revoke) await client.query(
        "DELETE FROM user_sessions WHERE sess->'admin'->>'staffId'=$1", [user.id]);
      await audit(actor,action,{staffId:user.id,...details},client);
      await client.query("COMMIT");
    } catch(error) {
      await client.query("ROLLBACK").catch(()=>{});
      throw error;
    } finally { client.release(); }
  }

  const adminChallengeLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    message: { error: "Too many sign-in requests. Please try again later." }
  });

  function challengeHash(token) {
    return crypto.createHash("sha256").update(token).digest("hex");
  }

  function expiredChallenge(res) {
    // A safe retry hint: rejected before either credential is checked.
    return res.status(403).set("Cache-Control","no-store").json({
      error: "Sign-in request expired. Please try again.",
      reason: "admin_challenge_expired"
    });
  }

  app.post("/api/admin/login-challenge", adminChallengeLimit, async (req, res, next) => {
    try {
      if (req.get("X-Admin-Login") !== "1") {
        return res.status(403).json({ error: "Please sign in from the admin page." });
      }
      // Persist the anonymous pre-login session explicitly before issuing a new
      // token, including a retry after an interrupted prior attempt.
      if (!req.session.admin && !req.session.customer) {
        req.session.adminLoginStarted = true;
        await new Promise((resolve, reject) => {
          req.session.save(error => error ? reject(error) : resolve());
        });
      }
      const token = crypto.randomBytes(32).toString("hex");
      const issued = await pool.query(
        `UPDATE user_sessions SET admin_challenge_hash = $2,
           admin_challenge_expires = NOW() + INTERVAL '5 minutes'
         WHERE sid = $1 AND expire > NOW()`,
        [req.sessionID, challengeHash(token)]
      );
      if (!issued.rowCount) return expiredChallenge(res);
      res.set("Cache-Control", "no-store").json({ token });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/admin/login", async (req, res, next) => {
    try {
      const token = req.get("X-Admin-Login-Token");
      if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) {
        return expiredChallenge(res);
      }
      const consumed = await pool.query(
        `UPDATE user_sessions SET admin_challenge_hash = NULL, admin_challenge_expires = NULL
         WHERE sid = $1 AND admin_challenge_hash = $2
           AND admin_challenge_expires > NOW() AND expire > NOW()`,
        [req.sessionID, challengeHash(token)]
      );
      if (!consumed.rowCount) {
        return expiredChallenge(res);
      }

      const username = cleanText(req.body?.username, 100);
      const password = typeof req.body?.password === "string"
        ? req.body.password
        : "";

      if (!username || !password || password.length>200) {
        return res.status(400).json({error:"Enter username and password."});
      }
      const network=networkIdentity(req.ip || req.socket?.remoteAddress);
      if(!network) return res.status(503).json({error:"Sign-in unavailable."});
      const ipKey=rateKey("staff-login-ip",network);
      const accountKey=rateKey("staff-login-account",username.toLowerCase());
      const ipWindow=await reserveCounter(pool,ipKey,10,900);
      const accountWindow=ipWindow && await reserveCounter(pool,accountKey,15,900);
      if(!accountWindow)return res.status(429).set("Retry-After","900").json({error:"Too many login attempts. Please wait 15 minutes."});

      let account = null;

      if (
        safeEqual(username, process.env.ADMIN_USERNAME) &&
        safeEqual(password, process.env.ADMIN_PASSWORD)
      ) {
        account = {
          username: process.env.ADMIN_USERNAME,
          displayName: "Founder & CEO",
          role: "owner",
          active: true
        };
      } else {
        const users = await getStaff();
        const user = users.find(
          item => item.username.toLowerCase() === username.toLowerCase()
        );

        if (
          user &&
          user.active &&
          verifyPassword(password, user.salt, user.passwordHash)
        ) {
          account = {
            username: user.username,
            displayName: user.displayName,
            role: user.role,
            staffId: user.id,
            permissions: effectivePermissions(user),
            active: true
          };
        }
      }

      if (!account) {
        return res.status(401).json({
          error: "Incorrect username or password, or account disabled."
        });
      }

      await releaseCounter(pool,ipKey,ipWindow);
      await releaseCounter(pool,accountKey,accountWindow);

      req.session.regenerate(error => {
        if (error) return next(error);

        req.session.admin = { ...account, issuedAt: Date.now() };

        req.session.save(async saveError => {
          if (saveError) return next(saveError);

          await audit(account, "login");

          res.json({
            ok: true,
            user: {
              username: account.username,
              displayName: account.displayName,
              role: account.role
            }
          });
        });
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/admin/session/activity", requireAdmin, (_req, res) => res.sendStatus(204));

  app.get("/api/admin/me", requireAdmin, (req, res) => {
    const user = req.adminSession;
    res.json({
      authenticated: true,
      // Mirror the verified deadline for clients that cannot read the custom header.
      sessionRemainingMs: Number(res.get("X-Session-Remaining-Ms")),
      role: user.role,
      username: user.username,
      displayName: user.displayName,
      isOwner: user.role === "owner",
      permissions: effectivePermissions(user)
    });
  });

  app.post("/api/admin/logout", async (req, res, next) => {
    const user = req.session?.admin;

    if (user) await audit(user, "logout");

    req.session.destroy(error => {
      res.clearCookie(SESSION_COOKIE, {
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production"
      });

      if (error) return next(error);

      res.json({ ok: true });
    });
  });

  app.get(
    "/api/admin/staff",
    requireAdmin,
    requireOwner,
    async (req, res, next) => {
      try {
        const users = await getStaff();
        res.json({ staff: users.filter(user => req.adminSession.role === "owner" || user.role === "staff").map(publicStaff) });
      } catch (error) {
        next(error);
      }
    }
  );

  app.post(
    "/api/admin/staff",
    requireAdmin,
    requireOwner,
    async (req, res, next) => {
      try {
        const username = cleanText(req.body?.username, 60);
        const displayName = cleanText(req.body?.displayName, 100);
        const password = typeof req.body?.password === "string"
          ? req.body.password
          : "";
        const role = req.body?.role;
        const permissions = req.body?.permissions === undefined
          ? [...(ROLE_PERMISSIONS[role] || ROLE_PERMISSIONS.staff)]
          : validatePermissions(req.body.permissions);

        if (req.body?.permissions !== undefined && permissions === null) {
          return res.status(400).json({ error: "One or more permissions are invalid." });
        }
        if (!/^[a-zA-Z0-9._-]{3,60}$/.test(username)) {
          return res.status(400).json({
            error: "Username must be 3–60 characters using letters, numbers, dots, underscores or hyphens."
          });
        }

        if (
          displayName.length < 2 ||
          password.length < 10 ||
          !["manager", "staff"].includes(role)
        ) {
          return res.status(400).json({
            error: "Provide a display name, password of at least 10 characters, and Manager or Staff role."
          });
        }

        const users = await getStaff();

        if (users.some(
          user => user.username.toLowerCase() === username.toLowerCase()
        )) {
          return res.status(409).json({
            error: "That username already exists."
          });
        }

        const hashed = hashPassword(password);

        const user = {
          id: crypto.randomUUID(),
          username,
          displayName,
          role,
          permissions,
          active: true,
          salt: hashed.salt,
          passwordHash: hashed.hash,
          createdAt: new Date().toISOString()
        };

        await saveStaffChange(req.adminSession,"staff.created",user,{role});

        res.status(201).json({
          ok: true,
          staff: publicStaff(user)
        });
      } catch (error) {
        next(error);
      }
    }
  );

  app.patch(
    "/api/admin/staff/:id",
    requireAdmin,
    requireOwner,
    async (req, res, next) => {
      try {
        const users = await getStaff();
        const user = users.find(item => item.id === req.params.id);

        if (!user) {
          return res.status(404).json({
            error: "Staff account not found."
          });
        }

        if (req.body?.role !== undefined) {
          if (!["manager", "staff"].includes(req.body.role)) {
            return res.status(400).json({
              error: "Staff can only be Manager or Staff."
            });
          }

          user.role = req.body.role;
          if (!Array.isArray(user.permissions)) user.permissions = [...(ROLE_PERMISSIONS[user.role] || ROLE_PERMISSIONS.staff)];
        }

        if (req.body?.permissions !== undefined) {
          const permissions = validatePermissions(req.body.permissions);
          if (permissions === null) return res.status(400).json({ error: "One or more permissions are invalid." });
          user.permissions = permissions;
        }

        if (req.body?.active !== undefined) {
          user.active = Boolean(req.body.active);
        }

        let passwordChanged = false;

        if (req.body?.password !== undefined) {
          if (
            typeof req.body.password !== "string" ||
            req.body.password.length < 10
          ) {
            return res.status(400).json({
              error: "New password must be at least 10 characters."
            });
          }

          const hashed = hashPassword(req.body.password);
          user.salt = hashed.salt;
          user.passwordHash = hashed.hash;
          passwordChanged = true;
        }

        await saveStaffChange(req.adminSession,"staff.updated",user,{passwordChanged},!user.active||passwordChanged);

        res.json({ ok: true, staff: publicStaff(user) });
      } catch (error) {
        next(error);
      }
    }
  );

  // Separate privileged credential rotation from ordinary role/permission changes.
  app.post(
    "/api/admin/staff/:id/reset-password",
    requireAdmin,
    requireOwner,
    async (req, res, next) => {
      try {
        const user = (await getStaff()).find(item => item.id === req.params.id);
        if (!user) return res.status(404).json({ error: "Staff account not found." });
        if (req.adminSession.role !== "owner") {
          return res.status(403).json({ error: "Only the store owner can reset a staff password." });
        }
        const password = req.body?.password, confirmPassword = req.body?.confirmPassword;
        if (typeof password !== "string" || password.length < 10 || password.length > 128 ||
            typeof confirmPassword !== "string" || password !== confirmPassword) {
          return res.status(400).json({ error: "Enter matching new passwords (10–128 characters)." });
        }
        const hashed = hashPassword(password);
        user.salt = hashed.salt;
        user.passwordHash = hashed.hash;
        await saveStaffChange(req.adminSession,"staff.password_reset",user,{},true);
        res.set("Cache-Control", "no-store").json({ ok: true });
      } catch (error) { next(error); }
    }
  );

  app.delete(
    "/api/admin/staff/:id",
    requireAdmin,
    requireOwner,
    async (req, res, next) => {
      try {
        const users = await getStaff();
        const user = users.find(item => item.id === req.params.id);

        if (!user) {
          return res.status(404).json({
            error: "Staff account not found."
          });
        }

        await saveStaffChange(req.adminSession,"staff.deleted",user,{},true);

        res.json({ ok: true });
      } catch (error) {
        next(error);
      }
    }
  );

  app.get(
    "/api/admin/audit",
    requireAdmin,
    requirePermission("audit.view"),
    async (_req, res, next) => {
      try {
        const result = await pool.query(
          `SELECT id, actor, role, action, details, created_at AS at
           FROM audit_logs
           ORDER BY id DESC
           LIMIT 100`
        );

        res.json({ events: result.rows });
      } catch (error) {
        next(error);
      }
    }
  );
};
