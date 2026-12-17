import { useTranslation } from 'react-i18next';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { DispatchTeam } from '@/api/todos';
import type { UserSite } from '@/api/types';

/** Radix selects cannot hold an empty value. */
const WHOLE_TEAM = 'team';

/** The team of a todo; with several sites, the site is named too. */
export function TeamSelect({
    id,
    teams,
    sites = [],
    value,
    onChange,
    className,
    compact = false,
}: {
    id?: string;
    teams: DispatchTeam[];
    sites?: UserSite[];
    value: string;
    onChange: (teamId: string) => void;
    className?: string;
    compact?: boolean;
}) {
    const { t } = useTranslation();
    const named = sites.length > 1;
    const label = (team: DispatchTeam) =>
        named ? `${team.name} (${sites.find((site) => site.siteId === team.siteId)?.siteName ?? ''})` : team.name;
    return (
        <Select value={value} onValueChange={onChange}>
            <SelectTrigger
                id={id}
                size={compact ? 'sm' : 'default'}
                aria-label={t('todos.team.label')}
                className={className ?? (compact ? 'h-8 max-w-[14rem] bg-background text-xs' : 'w-full')}
            >
                <SelectValue placeholder={t('todos.team.label')} />
            </SelectTrigger>
            <SelectContent>
                {teams.map((team) => (
                    <SelectItem key={team.id} value={String(team.id)}>
                        {label(team)}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}

/** The whole team, or one person of it. */
export function MemberSelect({
    id,
    team,
    value,
    onChange,
}: {
    id?: string;
    team: DispatchTeam | undefined;
    value: string;
    onChange: (memberId: string) => void;
}) {
    const { t } = useTranslation();
    return (
        <Select value={value || WHOLE_TEAM} onValueChange={(next) => onChange(next === WHOLE_TEAM ? '' : next)}>
            <SelectTrigger id={id} aria-label={t('todos.dialog.assignTo')} className="w-full">
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value={WHOLE_TEAM}>{t('todos.team.wholeTeam')}</SelectItem>
                {(team?.members ?? []).map((member) => (
                    <SelectItem key={member.id} value={String(member.id)}>
                        {member.fullname || member.username}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}

/** A member shares a todo with one of their teams, or with one person of it. */
export function TeamAssignment({
    idPrefix,
    teams,
    sites,
    teamId,
    memberId,
    onChange,
}: {
    idPrefix: string;
    teams: DispatchTeam[];
    sites?: UserSite[];
    teamId: string;
    memberId: string;
    onChange: (next: { teamId: string; memberId: string }) => void;
}) {
    const { t } = useTranslation();
    const team = teams.find((candidate) => String(candidate.id) === teamId);
    return (
        <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
                <Label htmlFor={`${idPrefix}-team`}>{t('todos.team.label')}</Label>
                <TeamSelect
                    id={`${idPrefix}-team`}
                    teams={teams}
                    sites={sites}
                    value={teamId}
                    // The person belonged to the team left behind.
                    onChange={(next) => onChange({ teamId: next, memberId: '' })}
                />
            </div>
            <div className="space-y-2">
                <Label htmlFor={`${idPrefix}-member`}>{t('todos.dialog.assignTo')}</Label>
                <MemberSelect
                    id={`${idPrefix}-member`}
                    team={team}
                    value={memberId}
                    onChange={(next) => onChange({ teamId, memberId: next })}
                />
            </div>
        </div>
    );
}
