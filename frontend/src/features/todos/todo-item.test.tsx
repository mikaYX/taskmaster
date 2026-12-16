import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Todo } from '@/api/todos';
import { TodoItem } from './todo-item';
import i18n from '@/lib/i18n';

beforeAll(async () => {
    await i18n.changeLanguage('fr');
});

const todo: Todo = {
    id: 1,
    title: 'Préparer la visite',
    isCompleted: false,
    completedAt: null,
    dueDate: null,
    scope: 'PRIVATE',
    priority: 'NORMAL',
    description: null,
    dueTime: null,
    remindBeforeMinutes: null,
    position: 0,
    assigneeId: null,
    assignee: null,
    parentId: null,
    completedBy: null,
    groupId: null,
    userId: 7,
    createdAt: '2026-10-19T10:00:00.000Z',
};

const subtask = (id: number, isCompleted: boolean): Todo => ({
    ...todo,
    id,
    title: `Étape ${id}`,
    parentId: 1,
    isCompleted,
});

function setup(props: Partial<Parameters<typeof TodoItem>[0]> = {}) {
    const actions = {
        onToggle: vi.fn(),
        onRename: vi.fn(),
        onEdit: vi.fn(),
        onDelete: vi.fn(),
        onAddSubtask: vi.fn(),
    };
    render(<TodoItem todo={todo} canManage {...actions} {...props} />);
    return { ...actions, user: userEvent.setup() };
}

const collective: Todo = { ...todo, scope: 'COLLECTIVE' };
const person = { id: 9, username: 'marie', fullname: 'Marie Durand' };

describe('TodoItem collective', () => {
    it('lets anyone take an unassigned todo', async () => {
        const onTake = vi.fn();
        const { user } = setup({ todo: collective, canManage: false, currentUserId: 9, onTake, onRelease: vi.fn() });

        await user.click(screen.getByRole('button', { name: 'Je prends' }));

        expect(onTake).toHaveBeenCalledWith(collective);
    });

    it('shows who is in charge and lets that person give it back', async () => {
        const onRelease = vi.fn();
        const taken = { ...collective, assigneeId: 9, assignee: person };
        const { user } = setup({ todo: taken, canManage: false, currentUserId: 9, onTake: vi.fn(), onRelease });

        expect(screen.getByText('Vous')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Je prends' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Libérer' }));

        expect(onRelease).toHaveBeenCalledWith(taken);
    });

    it("names someone else's assignee and hides the release button from other members", () => {
        const taken = { ...collective, assigneeId: 9, assignee: person };
        setup({ todo: taken, canManage: false, currentUserId: 3, onTake: vi.fn(), onRelease: vi.fn() });

        expect(screen.getByText('Marie Durand')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Libérer' })).toBeNull();
    });

    it('opens the comments and files, with their count', async () => {
        const onOpenDetails = vi.fn();
        const busy = { ...todo, _count: { comments: 2, attachments: 1 } };
        const { user } = setup({ todo: busy, onOpenDetails });

        expect(screen.getByText('3')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Commentaires et fichiers' }));

        expect(onOpenDetails).toHaveBeenCalledWith(busy);
    });

    it('shows the time of day next to the due date', () => {
        const due = new Date();
        due.setUTCHours(0, 0, 0, 0);
        setup({ todo: { ...todo, dueDate: due.toISOString(), dueTime: '14:30' } });

        expect(screen.getByText("Aujourd'hui 14:30")).toBeTruthy();
    });

    it('reorders with Alt + arrow keys from the handle', async () => {
        const onMove = vi.fn();
        const drag = {
            dragging: false,
            over: false,
            onDragStart: vi.fn(),
            onDragEnd: vi.fn(),
            onDragOver: vi.fn(),
            onDrop: vi.fn(),
            onMove,
            isFirst: true,
            isLast: false,
        };
        const { user } = setup({ drag });

        screen.getByRole('button', { name: /Déplacer/ }).focus();
        await user.keyboard('{Alt>}{ArrowDown}{/Alt}');

        expect(onMove).toHaveBeenCalledWith('down');

        // On a phone nothing can be dragged: the same moves are in a menu.
        await user.click(screen.getByRole('button', { name: /Autres actions/ }));
        expect(screen.getByRole('menuitem', { name: 'Monter' }).getAttribute('aria-disabled')).toBe('true');
        await user.click(screen.getByRole('menuitem', { name: 'Mettre en dernier' }));
        expect(onMove).toHaveBeenLastCalledWith('bottom');
    });

    it('names the site only for someone who works on several', () => {
        const onSite = { ...todo, site: { id: 2, name: 'Lyon' } };
        setup({ todo: onSite });
        expect(screen.queryByText('Lyon')).toBeNull();
        cleanup();

        setup({ todo: onSite, showSite: true });
        expect(screen.getByText('Lyon')).toBeTruthy();
    });
});

describe('TodoItem', () => {
    it('shows subtask progress and reveals the subtasks on demand', async () => {
        const { user } = setup({ subtasks: [subtask(2, true), subtask(3, false)] });

        expect(screen.getByText('1/2')).toBeTruthy();
        expect(screen.queryByText('Étape 2')).toBeNull();

        await user.click(screen.getByRole('button', { name: /Afficher les sous-tâches/ }));

        expect(screen.getByText('Étape 2')).toBeTruthy();
        expect(screen.getByText('Étape 3')).toBeTruthy();
    });

    it('adds a subtask from the expanded list', async () => {
        const { user, onAddSubtask } = setup();

        await user.click(screen.getByRole('button', { name: 'Ajouter une sous-tâche' }));
        await user.type(screen.getByLabelText('Nouvelle sous-tâche'), 'Réserver la salle');
        await user.click(screen.getByRole('button', { name: 'Ajouter' }));

        expect(onAddSubtask).toHaveBeenCalledWith(todo, 'Réserver la salle');
    });

    it('renames on double-click and Enter', async () => {
        const { user, onRename } = setup();

        await user.dblClick(screen.getByText('Préparer la visite'));
        const input = screen.getByLabelText('Titre de la tâche');
        await user.clear(input);
        await user.type(input, 'Préparer la réunion{Enter}');

        expect(onRename).toHaveBeenCalledWith(todo, 'Préparer la réunion');
    });

    it('cancels a rename with Escape', async () => {
        const { user, onRename } = setup();

        await user.dblClick(screen.getByText('Préparer la visite'));
        await user.type(screen.getByLabelText('Titre de la tâche'), 'x{Escape}');

        expect(onRename).not.toHaveBeenCalled();
        expect(screen.getByText('Préparer la visite')).toBeTruthy();
    });

    it('lets a read-only viewer tick but not rename, edit or delete', async () => {
        const { user, onToggle, onRename } = setup({ canManage: false });

        expect(screen.queryByRole('button', { name: 'Modifier la tâche' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Supprimer la tâche' })).toBeNull();
        await user.dblClick(screen.getByText('Préparer la visite'));
        expect(onRename).not.toHaveBeenCalled();

        await user.click(screen.getByRole('checkbox'));
        expect(onToggle).toHaveBeenCalledWith(todo, true);
    });

    it("shows the assignee's initials when there is no profile photo", () => {
        setup({
            todo: { ...collective, assigneeId: 9, assignee: { ...person, avatarUrl: null } },
            canManage: false,
            currentUserId: 3,
        });

        expect(screen.getByText('MD')).toBeTruthy();
    });

    it('says who completed a collective todo', () => {
        setup({
            todo: {
                ...todo,
                isCompleted: true,
                completedBy: { id: 3, username: 'marie', fullname: 'Marie Dupont' },
            },
        });

        expect(screen.getByText('par Marie Dupont')).toBeTruthy();
    });
});

describe('TodoItem markers', () => {
    it('tells private from collective todos, but not on subtasks', () => {
        setup();
        expect(screen.getByRole('img', { name: 'Tâche privée' })).toBeTruthy();
        cleanup();
        setup({ todo: collective });
        expect(screen.getByRole('img', { name: 'Tâche collective' })).toBeTruthy();
        cleanup();
        setup({ todo: subtask(2, false) });
        expect(screen.queryByRole('img')).toBeNull();
    });

    it('names an unusual priority in words, not only with a color', () => {
        setup({ todo: { ...todo, priority: 'URGENT' } });
        expect(screen.getByText('Urgente')).toBeTruthy();
    });

    it('says "Normale" too on a todo, but not on its subtasks', () => {
        setup();
        expect(screen.getByText('Normale')).toBeTruthy();
        cleanup();
        setup({ todo: subtask(2, false) });
        expect(screen.queryByText('Normale')).toBeNull();
    });

    it('puts the subtask counter after the markers, so the lines of the list line up', () => {
        setup({ todo: { ...todo, priority: 'HIGH' }, subtasks: [subtask(2, true), subtask(3, false)] });
        const flag = screen.getByText('Haute');
        const marker = screen.getByRole('img', { name: 'Tâche privée' });
        const counter = screen.getByText('1/2');
        expect(flag.compareDocumentPosition(marker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(marker.compareDocumentPosition(counter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('opens the web address of a title', () => {
        setup({ todo: { ...todo, title: 'Voir https://example.com' } });
        expect(screen.getByRole('link', { name: 'https://example.com' }).getAttribute('rel')).toContain('noopener');
    });
});

describe('TodoItem unread comments', () => {
    it('colors the comment button and says it in words when comments are unread', () => {
        const { container } = render(
            <TodoItem todo={{ ...todo, unreadComments: 2, _count: { comments: 3, attachments: 0 } }} canManage onToggle={vi.fn()} onRename={vi.fn()} onEdit={vi.fn()} onDelete={vi.fn()} onAddSubtask={vi.fn()} onOpenDetails={vi.fn()} />,
        );

        const button = screen.getByRole('button', { name: /2 nouveaux commentaires/ });
        expect(button.getAttribute('data-unread')).toBe('true');
        expect(button.textContent).toContain('2 nouveaux');
        expect(container.querySelector('[data-unread="true"]')).not.toBeNull();
    });

    it('stays plain when everything was read', () => {
        render(
            <TodoItem todo={{ ...todo, unreadComments: 0, _count: { comments: 3, attachments: 0 } }} canManage onToggle={vi.fn()} onRename={vi.fn()} onEdit={vi.fn()} onDelete={vi.fn()} onAddSubtask={vi.fn()} onOpenDetails={vi.fn()} />,
        );

        const button = screen.getByRole('button', { name: "Commentaires et fichiers" });
        expect(button.getAttribute('data-unread')).toBeNull();
        expect(button.textContent).toBe('3');
    });
});

