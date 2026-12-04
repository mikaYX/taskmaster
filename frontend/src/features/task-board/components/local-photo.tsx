import { useEffect, useRef } from 'react';

/**
 * Thumbnail of a file just uploaded: read locally, so nothing is downloaded back. A data URL,
 * because the production content security policy does not allow `blob:` images.
 */
export function LocalPhoto({ file, alt }: { file: File; alt: string }) {
    const image = useRef<HTMLImageElement>(null);
    useEffect(() => {
        const reader = new FileReader();
        reader.onload = () => { if (image.current) image.current.src = String(reader.result); };
        reader.readAsDataURL(file);
        return () => reader.abort();
    }, [file]);
    return <img ref={image} alt={alt} className="h-20 w-24 rounded-lg border bg-muted object-cover" />;
}
