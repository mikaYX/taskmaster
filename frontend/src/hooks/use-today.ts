import { useEffect, useState } from 'react';
import { format } from 'date-fns';

const today = () => format(new Date(), 'yyyy-MM-dd');

/** Current day (`yyyy-MM-dd`), followed by a page left open past midnight, such as a wall screen. */
export function useToday(): string {
    const [day, setDay] = useState(today);
    useEffect(() => {
        // Setting the same day again does not render anything.
        const check = () => setDay(today());
        const timer = window.setInterval(check, 60_000);
        document.addEventListener('visibilitychange', check);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', check);
        };
    }, []);
    return day;
}
