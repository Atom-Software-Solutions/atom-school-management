import * as React from 'react';

/** A neutral person silhouette for students without a photo. */
export function AvatarPlaceholder({ size = 96 }: { size?: number }) {
    return (
        <svg viewBox="0 0 96 96" width={size} height={size} style={{ display: 'block' }}>
            <rect width="96" height="96" fill="#e5e7eb" />
            <circle cx="48" cy="38" r="17" fill="#9ca3af" />
            <path d="M14 96c2-19 16-31 34-31s32 12 34 31z" fill="#9ca3af" />
        </svg>
    );
}
