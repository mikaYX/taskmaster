import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, ImageOff, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { tasksApi } from '@/api/tasks';

/** Thumbnail of a photo recorded with an occurrence; opens the picture in a new tab. */
export function EvidencePhoto({ taskId, id, label }: { taskId: number; id: string; label: string }) {
    const { t } = useTranslation();
    // The route needs the session, so the picture cannot simply be linked: it is fetched first.
    const { data, isError } = useQuery({ queryKey: ['task-evidence', taskId, id], queryFn: () => tasksApi.downloadEvidence(taskId, id), staleTime: Infinity, gcTime: 0 });
    const link = useRef<HTMLAnchorElement>(null);
    const image = useRef<HTMLImageElement>(null);
    useEffect(() => {
        if (!data) return;
        // A tab can only be opened on a `blob:` address, while the production content security
        // policy only lets the page itself display a `data:` one.
        const url = URL.createObjectURL(data);
        if (link.current) link.current.href = url;
        const reader = new FileReader();
        reader.onload = () => { if (image.current) image.current.src = String(reader.result); };
        reader.readAsDataURL(data);
        return () => { reader.abort(); URL.revokeObjectURL(url); };
    }, [data]);

    if (isError) return <p className="flex items-center gap-2 text-xs text-destructive"><ImageOff aria-hidden="true" className="h-4 w-4" />{t('execution.photoLoadFailed')}</p>;
    if (!data) return <div className="flex h-24 w-32 items-center justify-center rounded-lg border bg-muted"><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin text-muted-foreground" /></div>;
    return <a ref={link} target="_blank" rel="noopener noreferrer" title={t('execution.openPhoto')} aria-label={`${t('execution.openPhoto')} : ${label}`} className="group relative block h-24 w-32 overflow-hidden rounded-lg border bg-muted outline-none hover:border-primary focus-visible:ring-[3px] focus-visible:ring-ring/50">
        <img ref={image} alt="" className="h-full w-full object-cover" />
        <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
            <ExternalLink aria-hidden="true" className="h-5 w-5" />
        </span>
    </a>;
}
