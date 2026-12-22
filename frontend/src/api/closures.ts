import { http } from './http';

export interface Closure {
    id: number;
    label: string;
    /** `yyyy-MM-dd`, both days included. */
    startDate: string;
    endDate: string;
    /** No site and no team: every site. */
    site: { id: number; name: string } | null;
    group: { id: number; name: string; siteId: number; siteName: string } | null;
    state: 'upcoming' | 'current' | 'past';
    /** The current day where the closure applies. */
    today: string;
    canManage: boolean;
}

export interface CreateClosureDto {
    label: string;
    startDate: string;
    endDate: string;
    siteId?: number;
    groupId?: number;
}

export type UpdateClosureDto = Partial<Pick<CreateClosureDto, 'label' | 'startDate' | 'endDate'>>;

export const closuresApi = {
    list: () => http.get<Closure[]>('/closures'),
    create: (dto: CreateClosureDto) => http.post<Closure>('/closures', dto),
    update: (id: number, dto: UpdateClosureDto) => http.put<Closure>(`/closures/${id}`, dto),
    /** Deletes it, or ends it when it has already begun. */
    remove: (id: number) => http.delete<{ ended: boolean }>(`/closures/${id}`),
};
