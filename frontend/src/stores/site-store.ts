import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { UserSite } from '@/api/types';

interface SiteState {
    /** Site chosen in the header; null for all the sites of the account. */
    currentSiteId: number | null;

    setCurrentSiteId: (siteId: number | null) => void;
    /** Forgets a remembered site that the account may no longer open. */
    keepOnly: (sites: UserSite[]) => void;
}

export const useSiteStore = create<SiteState>()(
    persist(
        (set, get) => ({
            currentSiteId: null,

            setCurrentSiteId: (siteId) => set({ currentSiteId: siteId }),

            keepOnly: (sites) => {
                const current = get().currentSiteId;
                if (current !== null && !sites.some((site) => site.siteId === current)) set({ currentSiteId: null });
            },
        }),
        {
            name: 'taskmaster-site',
            partialize: (state) => ({
                currentSiteId: state.currentSiteId,
            }),
        }
    )
);
