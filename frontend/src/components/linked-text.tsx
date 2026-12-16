const URL_PATTERN = /(https?:\/\/[^\s<>"]+)/g;

/** Plain text whose web addresses can be opened. Only http(s), always in a new tab. */
export function LinkedText({ text }: { text: string }) {
    return text.split(URL_PATTERN).map((part, index) => {
        if (index % 2 === 0) return part;
        // The full stop or bracket that ends the sentence is not part of the address.
        const url = part.replace(/[.,;:!?)\]]+$/, '');
        return (
            <span key={index}>
                <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary underline-offset-4 hover:underline focus-visible:underline"
                >
                    {url}
                </a>
                {part.slice(url.length)}
            </span>
        );
    });
}
