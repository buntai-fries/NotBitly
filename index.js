import "dotenv/config";
import express from "express";
import { nanoid } from "nanoid";
import path from "path";
import { fileURLToPath } from "url";
import { Redis } from "@upstash/redis";
import { OAuth2Client } from "google-auth-library";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const port = process.env.PORT || 3000;

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN,
});

app.set("trust proxy", 2);
app.use(express.static(path.join(__dirname, "public")));
app.use(express.json());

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

async function generateID(longUrl) {
  for (let i = 0; i < 5; i++) {
    const shortID = nanoid(8);
    const saved = await redis.set(shortID, longUrl, { nx: true });
    if (saved) {
      return shortID;
    }
  }
  throw new Error("Failed to generate the new ID.");
}

function isValidHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch (error) {
    return false;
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

app.post("/api/conversion", requireGoogleUser, async (req, res) => {
  const longUrl = req.body?.originalUrl;

  if (typeof longUrl !== "string" || !isValidHttpUrl(longUrl)) {
    return res.status(400).json({
      message:
        "Please enter a valid link that starts with http:// or https://.",
    });
  }

  try {
    const shortID = await generateID(longUrl);
    const baseUrl =
      process.env.BASE_URL || `${req.protocol}://${req.get("host")}`;

    res.json({
      message: "Conversion Completed.",
      shortLink: `${baseUrl}/${shortID}`,
      original: longUrl,
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ message: "Something went wrong on our side. Please try again." });
  }
});

app.get("/:shortID", async (req, res) => {
  try {
    const originalLink = await redis.get(req.params.shortID);
    if (originalLink) {
      res.redirect(originalLink);
    } else {
      res.status(404).send("Error, the link was broken!");
    }
  } catch (error) {
    res.status(500).send("Internal Server Error.");
  }
});

app.listen(port, () => {
  console.log(`The server ${port} is running!`);
});
