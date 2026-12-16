import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ProgressRing } from './progress-ring';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const SIZE = 72;
const STROKE = 8;
const CIRCUMFERENCE = Math.PI * (SIZE - STROKE);
const lengthOf = (id: string) => parseFloat(screen.getByTestId(id).getAttribute('stroke-dasharray')!);

describe('ProgressRing', () => {
    it('is full once nothing is left to do, the missed part following the done part', () => {
        render(<ProgressRing percentage={58} done={7} missed={5} total={12} size={SIZE} strokeWidth={STROKE} />);

        expect(screen.queryByText('58%')).not.toBeNull();
        expect(lengthOf('ring-done') + lengthOf('ring-missed')).toBeCloseTo(CIRCUMFERENCE);
        expect(parseFloat(screen.getByTestId('ring-missed').getAttribute('stroke-dashoffset')!)).toBeCloseTo(-lengthOf('ring-done'));
    });

    it('leaves empty the part that can still be done', () => {
        render(<ProgressRing percentage={25} done={1} missed={1} total={4} size={SIZE} strokeWidth={STROKE} />);

        expect(lengthOf('ring-done') + lengthOf('ring-missed')).toBeCloseTo(CIRCUMFERENCE / 2);
    });

    it('shows no missed part without missed tasks, and a full ring without any task', () => {
        render(<ProgressRing percentage={100} done={0} missed={0} total={0} size={SIZE} strokeWidth={STROKE} />);

        expect(lengthOf('ring-done')).toBeCloseTo(CIRCUMFERENCE);
        expect(screen.queryByTestId('ring-missed')).toBeNull();
    });
});
