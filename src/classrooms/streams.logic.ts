/** Class streams (pure: no database). A stream is a class linked under its parent: S1 -> S1 East. */
import { BadRequestException } from '@nestjs/common';

export interface StreamClass {
  id: string;
  name: string;
  parent_id: string | null;
  stream_name?: string | null;
  is_archived?: boolean;
}

/** "S1" + "East" -> "S1 East". */
export const streamFullName = (parentName: string, streamName: string) => `${parentName.trim()} ${streamName.trim()}`;

/** A cleaned stream name, or an error the admin can act on. */
export function cleanStreamName(raw: string | undefined | null): string {
  const name = (raw ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw new BadRequestException('Give the stream a name, e.g. East or A');
  if (name.length > 30) throw new BadRequestException('Stream names can be at most 30 characters');
  return name;
}

/** The active streams of a class. */
export const activeStreamsOf = <T extends StreamClass>(classes: T[], classId: string): T[] =>
  classes.filter((c) => c.parent_id === classId && !c.is_archived);

/**
 * Why students can't be enrolled straight into this class, or null when they can.
 * Once a class has streams, students go into one of its streams.
 */
export function enrollTargetProblem(cls: StreamClass, activeStreamCount: number): string | null {
  if (cls.parent_id === null && activeStreamCount > 0) {
    return `${cls.name} is split into streams. Enroll students into one of its streams instead.`;
  }
  return null;
}
