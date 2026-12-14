import { NextFunction, Request, Response } from "express";
import { verifyAuthToken } from "../crypto";
import { HttpError } from "./errorHandler";

declare global {
  namespace Express {
    interface Request {
      userId?: string;
      userEmail?: string;
    }
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    throw new HttpError(401, "Missing or invalid Authorization header");
  }

  const token = header.slice("Bearer ".length).trim();
  try {
    const payload = verifyAuthToken(token);
    req.userId = payload.sub;
    req.userEmail = payload.email;
    next();
  } catch {
    throw new HttpError(401, "Invalid or expired token");
  }
}
