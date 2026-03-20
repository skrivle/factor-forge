import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import {
  getDueFacts,
  getDueCount,
  getWeakFactsFromSrs,
  canViewChildStats,
  getUserSupportedTables,
  bootstrapSrsForUser,
} from '@/lib/db/queries';

// If fewer than this many facts are due today, pull in facts due within the next few days
const MIN_SESSION_SIZE = 10;
const LOOKAHEAD_DAYS = 2;

export async function GET(req: NextRequest) {
  try {
    const session = await auth();

    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const currentUserId = (session.user as any).id;
    const role = (session.user as any).role ?? 'child';
    const requestedUserId = req.nextUrl.searchParams.get('userId');

    let userId = currentUserId;
    if (requestedUserId && requestedUserId !== currentUserId) {
      if (role !== 'parent' && role !== 'admin') {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
      const allowed = await canViewChildStats(currentUserId, requestedUserId);
      if (!allowed) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
      userId = requestedUserId;
    }

    // Seed the SRS with all facts from the user's group tables (idempotent).
    // Failures here must never break the page — the user's existing due facts
    // should always be returned regardless.
    try {
      const supportedTables = await getUserSupportedTables(userId);
      await bootstrapSrsForUser(userId, supportedTables);
    } catch (bootstrapError) {
      console.error('SRS bootstrap failed (non-fatal):', bootstrapError);
    }

    // Fetch due facts and weak-area data in parallel
    const [dueTodayFacts, dueCount, weakQuestions] = await Promise.all([
      getDueFacts(userId),
      getDueCount(userId),
      getWeakFactsFromSrs(userId, 30),
    ]);

    // If today's queue is thin, pull in facts due within the next few days
    const dueQuestions =
      dueTodayFacts.length < MIN_SESSION_SIZE
        ? await getDueFacts(userId, LOOKAHEAD_DAYS)
        : dueTodayFacts;

    return NextResponse.json({
      dueQuestions,
      dueCount: dueQuestions.length,
      hasEnoughData: dueQuestions.length > 0,
      weakQuestions,
    });
  } catch (error) {
    console.error('Error fetching practice data:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
