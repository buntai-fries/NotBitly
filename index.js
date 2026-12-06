import "dotenv/config";
import express from "express";
import { nanoid } from "nanoid";
import path from "path";
import { fileURLToPath } from "url";
import { Redis } from "@upstash/redis";
import { OAuth2Client } from "google-auth-library";
import { pool } from "./src/config/db.js";
import { link } from "fs";
import { UAParser } from "ua-parser-js";
import geoip from "geoip-lite";
import rateLimit from "express-rate-limit";
import helmet from "helmet";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const port = process.env.PORT || 3000;
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN,
});
//rateLimit->factory_function
//Thus, we don't use new keyword.
const conversionLimiter = rateLimit({
  windowMs: 60 * 1000, //"windowMs"->in Millisecond
  limit: 10,
  keyGenerator: (req, res) => req.user.id, //callback is needed to by-pass ReferenceError
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    message: "Too many links created. Please wait a minute and try again.",
  },
});
// app.set->Express configuration and app.use->Registers middle-ware
app.set("trust proxy", 1);
// helmet config
app.use(
  helmet({
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "https://accounts.google.com",
          "https://unpkg.com",
          "https://cdn.jsdelivr.net",
          "https://challenges.cloudflare.com",
        ],
        styleSrc: [
          "'self'",
          "'unsafe-inline'",
          "https://accounts.google.com",
          "https://fonts.googleapis.com",
        ],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        frameSrc: [
          "'self'",
          "https://accounts.google.com",
          "https://challenges.cloudflare.com",
        ],
        connectSrc: [
          "'self'",
          "https://accounts.google.com",
          "https://cdn.jsdelivr.net",
          "https://unpkg.com",
        ],
        imgSrc: ["'self'", "data:", "https://*.googleusercontent.com"],
      },
    },
  }),
);
app.use(express.static(path.join(__dirname, "public")));
app.use(express.json());
const TURNSTILE_SECRET_KEY = process.env.TURNSTILE_SECRET_KEY;

// Verifies the Google ID token sent by auth.js. Rejects the request if the token
// is missing, forged, expired, or was issued for a different app.
async function requireGoogleUser(req, res, next) {
  const header = req.get("Authorization") || "";
  const idToken = header.startsWith("Bearer ") ? header.slice(7) : "";

  if (!idToken) {
    return res
      .status(401)
      .json({ message: "Sign in with Google to create a short link." });
  }

  try {
    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: process.env.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    req.user = { id: payload.sub, email: payload.email, name: payload.name };
    next();
  } catch (error) {
    res.status(401).json({
      message: "Your session has expired. Sign in again to continue.",
    });
  }
}

async function generateID(longUrl, ownerId) {
  for (let i = 0; i < 5; i++) {
    const shortID = nanoid(8);
    try {
      await pool.query(
        "INSERT INTO links (short_id, original_url, owner_id) VALUES ($1, $2, $3)",
        [shortID, longUrl, ownerId],
      );
    } catch (e) {
      if (e.code === "23505") {
        continue;
      } else {
        throw e;
      }
    }
    const saved = await redis.set(shortID, longUrl, { nx: true });
    if (saved) {
      return shortID;
    }
  }
  throw new Error("Failed to generate the new ID.");
}

function isValidHttpUrl(value) {
  // Cap-Limit
  if (typeof value !== "string" && value.length > 2048) {
    return false;
  }
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch (error) {
    return false; // much cleaner, no need to log since it's user fault
  }
}

// Cloudflare Turnstile Setup.
async function verifyTurnstile(req, res, next) {
  const token = req.body?.["cf-turnstile-response"];
  if (!token || typeof token !== "string") {
    // Bad Request
    return res.status(400).json({ message: "Turnstile token is missing." });
  }
  // trusting a raw cf-connecting-ip header lets anyone spoof it
  const ip = req.ip; // req.ip is better

  try {
    const formData = new URLSearchParams();
    formData.append("secret", TURNSTILE_SECRET_KEY);
    formData.append("response", token);
    formData.append("remoteip", ip);

    const result = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        body: formData,
      },
    );
    const outcome = await result.json();
    if (!outcome.success) {
      console.warn("Turnstile failed:", outcome["error-codes"]);
      return res.status(403).json({
        message: "Turnstile verification failed.",
      });
    }
    next();
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal Server Error." });
  }
}

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.get("/about", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "about.html"));
});

app.get("/converter", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "converter.html"));
});

app.get("/dashboard", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "dashboard.html"));
});

app.post(
  "/api/conversion",
  requireGoogleUser,
  conversionLimiter,
  verifyTurnstile,
  async (req, res) => {
    const longUrl = req.body?.originalUrl;

    if (typeof longUrl !== "string" || !isValidHttpUrl(longUrl)) {
      return res.status(400).json({
        message:
          "Please enter a valid link that starts with http:// or https://.",
      });
    }

    try {
      const shortID = await generateID(longUrl, req.user.id);
      const baseUrl =
        process.env.BASE_URL || `${req.protocol}://${req.get("host")}`;

      res.json({
        message: "Conversion Completed.",
        shortLink: `${baseUrl}/${shortID}`,
        original: longUrl,
      });
    } catch (error) {
      console.error(error);
      return res.status(500).json({
        message: "Something went wrong on our side. Please try again.",
      });
    }
  },
);

app.get("/api/links", requireGoogleUser, async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT short_id, original_url, created_at FROM links WHERE owner_id = $1 ORDER BY created_at DESC",
      [req.user.id],
    );
    res.json(result.rows);
  } catch (e) {
    console.error(e);
    return res
      .status(500)
      .json({ message: "Internal server error. /api/links..." });
  }
});

app.get(
  "/api/links/:shortID/analytics",
  requireGoogleUser,
  async (req, res) => {
    try {
      const result = await pool.query(
        "SELECT short_id, original_url, created_at FROM links WHERE short_id = $1 AND owner_id = $2",
        [req.params.shortID, req.user.id],
      );
      if (result.rows.length === 0) {
        return res.status(403).json({ message: "No Data Available." });
      }
      const [overTime, country, platform] = await Promise.all([
        pool.query(
          "SELECT TO_CHAR(clicked_at, 'YYYY-MM-DD') AS date, COUNT(*)::int AS count FROM clicks WHERE short_id = $1 GROUP BY date ORDER BY date ASC",
          [req.params.shortID],
        ),
        pool.query(
          "SELECT country, COUNT(*)::int AS count FROM clicks WHERE short_id = $1 GROUP BY country ORDER BY COUNT DESC",
          [req.params.shortID],
        ),
        pool.query(
          "SELECT platform, COUNT(*)::int AS count FROM clicks WHERE short_id = $1 GROUP BY platform ORDER BY COUNT DESC",
          [req.params.shortID],
        ),
      ]);
      res.json({
        link: result.rows[0],
        overTimes: overTime.rows,
        countries: country.rows,
        platforms: platform.rows,
      });
    } catch (e) {
      console.error(e);
      return res
        .status(500)
        .json({ message: "Internal server error. /api/links/analytics..." });
    }
  },
);

// Remove the link and the link related info
app.delete("/api/links/:shortID", requireGoogleUser, async (req, res) => {
  try {
    const result = await pool.query(
      "DELETE FROM links WHERE short_id = $1 AND owner_id = $2 RETURNING short_id",
      [req.params.shortID, req.user.id],
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ message: "The link is not available" });
    }
    try {
      await redis.del(req.params.shortID);
    } catch (e) {
      console.error(e);
    }
    // Resolves: Hanging request if Redis fails
    return res
      .status(200)
      .json({ message: "The link was deleted successfully" });
  } catch (error) {
    console.error(error);
    return res
      .status(500)
      .json({ message: "Something went wrong on our side. Please try again." });
  }
});

app.get("/:shortID", async (req, res) => {
  try {
    let originalLink = await redis.get(req.params.shortID);
    if (!originalLink) {
      const result = await pool.query(
        "SELECT original_url FROM links WHERE short_id = $1",
        [req.params.shortID],
      );
      originalLink =
        result.rows.length > 0 ? result.rows[0].original_url : null;
      if (!originalLink) {
        return res.status(404).send("Error, the link was broken!");
      }
      // warming the cache
      await redis.set(req.params.shortID, originalLink);
    }
    try {
      // extract the user-details
      const parser = new UAParser(req.get("user-agent"));
      let platform = parser.getOS().name || "Unknown OS";
      let country = geoip.lookup(req.ip)?.country || "NP";
      await pool.query(
        "INSERT INTO clicks (short_id, platform, country) VALUES ($1, $2, $3)",
        [req.params.shortID, platform, country],
      );
    } catch (e) {
      console.error("Internal Server Error.(Inner)", e);
    }
    res.redirect(originalLink);
  } catch (error) {
    return res.status(500).send("Internal Server Error.(Outer)");
  }
});

app.listen(port, () => {
  console.log(`The server ${port} is running!`);
});
