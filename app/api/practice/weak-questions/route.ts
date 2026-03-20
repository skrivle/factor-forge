import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { getDueFacts, getDueCount, getWeakFactsFromSrs, canViewChildStats } from '@/lib/db/queries';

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

    const [dueQuestions, dueCount, weakQuestions] = await Promise.all([
      getDueFacts(userId),
      getDueCount(userId),
      getWeakFactsFromSrs(userId, 30),
    ]);

    return NextResponse.json({
      dueQuestions,
      dueCount,
      hasEnoughData: dueCount > 0,
      weakQuestions,
    });
  } catch (error) {
    console.error('Error fetching practice data:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
