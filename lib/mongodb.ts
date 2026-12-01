import mongoose from 'mongoose';

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
  disabledUntil: number;
  loggedFallback: boolean;
}

declare global {
  // eslint-disable-next-line no-var
  var _mongooseCache: MongooseCache | undefined;
}

const cached: MongooseCache = global._mongooseCache || {
  conn: null,
  promise: null,
  disabledUntil: 0,
  loggedFallback: false,
};

if (!global._mongooseCache) {
  global._mongooseCache = cached;
}

export async function connectToDatabase(): Promise<typeof mongoose | null> {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri || mongoUri.trim() === '' || mongoUri.includes('your_mongodb')) {
    return null;
  }

  if (Date.now() < cached.disabledUntil) {
    return null;
  }

  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  if (!cached.promise) {
    cached.promise = mongoose
      .connect(mongoUri, {
        bufferCommands: false,
        serverSelectionTimeoutMS: 4000,
      })
      .then((m) => {
        cached.disabledUntil = 0;
        cached.loggedFallback = false;
        console.log('[MongoDB] Connected to MongoDB Atlas');
        return m;
      })
      .catch((err) => {
        const msg = String(err?.message || '');
        const isAuthFailure = /auth|unauthorized|credential/i.test(msg);
        // Back off for 1 hour on auth error (or 2 minutes on transient error) so API calls stay fast and quiet
        cached.disabledUntil = Date.now() + (isAuthFailure ? 3600_000 : 120_000);
        if (!cached.loggedFallback) {
          cached.loggedFallback = true;
          console.log('[MongoDB] Using built-in in-memory telemetry store (Atlas unavailable).');
        }
        cached.promise = null;
        return null as any;
      });
  }

  try {
    cached.conn = await cached.promise;
    return cached.conn;
  } catch {
    cached.promise = null;
    return null;
  }
}
