
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { getCsrfToken, useSession } from 'next-auth/react'
import { useAuthAddress } from '@/lib/hooks/useAuthAddress'
import { usePublicClient, useWalletClient } from '@/lib/hooks/useWallet'
import { useWriteContract } from '@/lib/hooks/useWriteContract'
import axios from 'axios'
import { Suspense } from 'react';

import Page from '../page'
import { useGuideData, Course, Guide } from '@/lib/hooks/useGuideData'

// Mock dependencies
vi.mock('next-auth/react')
vi.mock('@/lib/hooks/useAuthAddress')
vi.mock('@/lib/hooks/useWallet')
vi.mock('@/lib/hooks/useWriteContract')
vi.mock('@/lib/hooks/useGuideData')
vi.mock('axios')
// R-#256: el crucigrama descargado (sin respuestas) se usa cuando la petición falla.
const offlineCourseMocks = vi.hoisted(() => ({ getStoredPuzzle: vi.fn() }))
vi.mock('@/lib/offline-course-db', () => ({
  courseKey: (lang: string, prefix: string) => `${lang}/${prefix}`,
  getStoredPuzzle: offlineCourseMocks.getStoredPuzzle,
}))
vi.mock('next/navigation', () => ({
  useParams: () => ({ 
    lang: 'en',
    pathPrefix: 'course-prefix',
    pathSuffix: 'guide-suffix',
  }),
  useRouter: () => ({ push: vi.fn() }),
}))

const mockParams = Promise.resolve({
  lang: 'en',
  pathPrefix: 'course1',
  pathSuffix: 'guide1',
})


const mockSession = {
  data: {
    address: '0x1234567890123456789012345678901234567890',
    user: { id: '1', name: 'Test User', email: 'test@example.com' },
    expires: new Date(Date.now() + 2 * 86400 * 1000).toISOString(),
  },
  status: 'authenticated',
}

const mockAccount = {
  address: '0x1234567890123456789012345678901234567890',
  isConnecting: false,
  isReconnecting: false,
  isConnected: true,
  sessionAddress: '0x1234567890123456789012345678901234567890',
  storedAddress: '0x1234567890123456789012345678901234567890',
  isAuthenticated: true,
  isWalletAvailable: true,
}

const mockCourse: Course = {
    id: '1',
    titulo: 'Test Course',
    sinBilletera: false,
    conBilletera: true,
    idioma: 'en',
    prefijoRuta: 'test-course',
    creditosMd: '',
    guias: [],
}

const mockMyGuide: Guide = {
    titulo: 'Test Guide',
    sufijoRuta: 'test-guide',
}

const mockGuideData = {
  course: mockCourse,
  myGuide: {
      ...mockMyGuide,
      completed: false,
      receivedScholarship: false,
  },
  guideNumber: 1,
  loading: false,
  error: null,
  coursePath: '/en/course1',
  nextGuidePath: '',
  previousGuidePath: '',
  // R-#256 §3.10: el curso puede venir de la copia del dispositivo (sin conexión).
  fromDevice: false,
  downloadedAt: null,
  totalGuides: null,
  vaultCreated: null,
  scholarshipPerGuide: null,
  vaultBalance: null,
  profileScore: null,
  canSubmit: null,
  completedGuides: null,
  paidGuides: null,
  percentageCompleted: null,
  percentagePaid: null,
  scholarshipPaid: null,
  refreshCourseData: vi.fn(() => Promise.resolve()),
}

const mockCrosswordData = {
  grid: [
    [
      { letter: 'T', number: 1, isBlocked: false, userInput: '', belongsToWords: [1] },
      { letter: 'E', number: 2, isBlocked: false, userInput: '', belongsToWords: [1] },
    ],
    [
      { letter: 'S', number: 2, isBlocked: false, userInput: '', belongsToWords: [2] },
      { letter: 'T', isBlocked: true, userInput: '', belongsToWords: [] },
    ],
  ],
  placements: [
    { word: 'TE', row: 0, col: 0, direction: 'across', number: 1, clue: 'Clue 1' },
    { word: 'ST', row: 1, col: 0, direction: 'across', number: 2, clue: 'Clue 2' },
  ],
};


// Mock localStorage
const localStorageMock = (() => {
  let store: { [key: string]: string } = {};
  return {
    getItem: vi.fn((key: string) => store[key] || null),
    setItem: vi.fn((key: string, value: string) => {
      store[key] = value.toString();
    }),
    removeItem: vi.fn((key: string) => {
      delete store[key];
    }),
    clear: vi.fn(() => {
      for (const key in store) {
        delete store[key];
      }
    })
  };
})();

Object.defineProperty(window, 'localStorage', { value: localStorageMock });


describe('Crossword Page', () => {
  beforeEach(() => {
    // Assign mocks to the mocked functions
    vi.mocked(useSession).mockReturnValue(mockSession as any)
    vi.mocked(getCsrfToken).mockResolvedValue('mock-csrf-token');
    vi.mocked(useAuthAddress).mockReturnValue(mockAccount as any)
    vi.mocked(useGuideData).mockReturnValue(mockGuideData as any)
    vi.mocked(usePublicClient).mockReturnValue({} as any)
    vi.mocked(useWriteContract).mockReturnValue({ data: null, writeContract: vi.fn() } as any)
    vi.mocked(axios.get).mockResolvedValue({ data: mockCrosswordData })
    vi.mocked(axios.post).mockResolvedValue({ data: {} })
    offlineCourseMocks.getStoredPuzzle.mockResolvedValue(null)
  })

  afterEach(() => {
    localStorageMock.clear();
    vi.clearAllMocks()
  })

  describe('Component Rendering', () => {
    it('should display loading state from useGuideData', async () => {
        vi.mocked(useGuideData).mockReturnValue({ ...mockGuideData, loading: true });
        render(<Suspense fallback={<div>Loading test...</div>}><Page params={mockParams} /></Suspense>);
        await waitFor(() => {
            expect(screen.getByText('Loading test...')).toBeInTheDocument();
        })
    });

    it('should display error state from useGuideData', async () => {
        vi.mocked(useGuideData).mockReturnValue({ ...mockGuideData, loading: false, error: 'Custom Error' });
        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);
        await waitFor(() => {
            expect(screen.getByText('Error: Custom Error')).toBeInTheDocument();
        })
    });
    
    it('should display "Test not found" when course is missing', async () => {
        vi.mocked(useGuideData).mockReturnValue({ ...mockGuideData, course: null });
        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);
        await waitFor(() => {
            expect(screen.getByText('Test not found.')).toBeInTheDocument();
        })
    });
  });

  describe('API Interaction', () => {
    it('should fetch new crossword data if nothing is in localStorage', async () => {
        localStorageMock.getItem.mockReturnValueOnce(null);
        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);
        await waitFor(() => {
          expect(axios.get).toHaveBeenCalled();
          expect(screen.getAllByText('Clue 1').length).toBeGreaterThan(0);
        });
    });

    it('should fetch new data if localStorage state is for a different puzzle', async () => {
        const oldState = {
          grid: [],
          placements: [],
          courseId: '99', // Different courseId
          guideId: 99,  // Different guideId
        };
        localStorageMock.getItem.mockReturnValueOnce(JSON.stringify(oldState));

        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);

        await waitFor(() => {
          expect(axios.get).toHaveBeenCalled();
          expect(screen.getAllByText('Clue 1').length).toBeGreaterThan(0);
        });
    });
  });

  describe('User Interaction and State', () => {
    it('should restore crossword state from localStorage if valid', async () => {
        const savedState = {
          grid: [
            [
              { letter: 'T', number: 1, isBlocked: false, userInput: 'A', belongsToWords: [1] },
            ]
          ],
          placements: mockCrosswordData.placements,
          courseId: '1',
          guideId: 1,
        };
        localStorageMock.getItem.mockReturnValueOnce(JSON.stringify(savedState));

        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);

        await waitFor(() => {
          // R-#314: la página ahora también consulta /api/scholarship; lo que no
          // debe pedirse es un crucigrama nuevo.
          const crosswordCalls = vi.mocked(axios.get).mock.calls.filter(([url]) =>
            String(url).includes('/api/crossword'),
          );
          expect(crosswordCalls).toHaveLength(0);
          const input = screen.getByDisplayValue('A') as HTMLInputElement;
          expect(input).toBeInTheDocument();
        });
    });

    it('should save progress to localStorage on input change', async () => {
        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);
        
        await waitFor(() => {
            expect(screen.getAllByText('Clue 1').length).toBeGreaterThan(0);
        })
        
        const firstInput = screen.getAllByRole('textbox')[0];
        fireEvent.change(firstInput, { target: { value: 'X' } });

        await waitFor(() => {
          expect(localStorage.setItem).toHaveBeenCalled();
          const lastCallIndex = localStorageMock.setItem.mock.calls.length - 1;
          const savedData = JSON.parse(localStorageMock.setItem.mock.calls[lastCallIndex][1]);
          expect(savedData.grid[0][0].userInput).toBe('X');
        });
    });

    // R-#19: la pista de la palabra activa junto a la rejilla y la navegación
    // entre pistas con los botones ‹ ›.
    it('shows the active clue next to the grid and navigates between clues', async () => {
        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);

        const bar = await screen.findByTestId('active-clue');
        expect(bar).toHaveTextContent('Clue 1');
        expect(bar).toHaveTextContent('Across');

        fireEvent.click(screen.getByRole('button', { name: 'Next clue' }));
        await waitFor(() => {
          expect(screen.getByTestId('active-clue')).toHaveTextContent('Clue 2');
        });

        fireEvent.click(screen.getByRole('button', { name: 'Previous clue' }));
        await waitFor(() => {
          expect(screen.getByTestId('active-clue')).toHaveTextContent('Clue 1');
        });
    });

    // R-#19: en móvil las pistas empiezan plegadas; el botón las abre y cierra.
    // R-#19 (2026-12-13): las pistas se ven siempre, también en móvil; el botón
    // "Show clues / Hide clues" se quitó porque sobraba.
    it('shows the clue lists without a Show clues button', async () => {
        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);

        const list = await screen.findByTestId('clue-lists');
        expect(list).toHaveTextContent('Clue 1');
        expect(screen.queryByRole('button', { name: /Show clues|Hide clues/i })).not.toBeInTheDocument();
        expect(list.className).not.toContain('hidden');
    });

    // Regresión 2026-12-13: la API envía `word: '-'` (no filtra la respuesta). La
    // página medía la palabra con `p.word.length` (= 1), así que `activeWord` sólo
    // reconocía la primera casilla: al tocar la 2.ª letra de `afraid` (cruzada con
    // `ceased`) la pista activa no cambiaba.
    it('selects the crossing word by its clue when the API hides the answer (word "-")', async () => {
        const N = 6
        const grid = Array.from({ length: N }, (_, r) =>
          Array.from({ length: N }, (_, c) => {
            const belongs: number[] = []
            if (c === 0) belongs.push(1) // ceased, vertical en la columna 0
            if (r === 2) belongs.push(2) // afraid, horizontal en la fila 2
            return {
              letter: '',
              isBlocked: belongs.length === 0,
              userInput: '',
              belongsToWords: belongs,
            }
          }),
        )
        vi.mocked(axios.get).mockResolvedValue({
          data: {
            grid,
            placements: [
              { word: '-', row: 0, col: 0, direction: 'down', number: 1, clue: 'ceased clue' },
              { word: '-', row: 2, col: 0, direction: 'across', number: 2, clue: 'afraid clue' },
            ],
          },
        } as any)

        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);
        const inputs = await waitFor(() => {
          const found = screen.getAllByRole('textbox') as HTMLInputElement[]
          expect(found.length).toBe(11)
          return found
        })
        const at = (r: number, c: number) =>
          inputs.find((i) => i.dataset.row === String(r) && i.dataset.col === String(c))!

        fireEvent.pointerDown(at(0, 0))
        await waitFor(() => expect(screen.getByTestId('active-clue-text')).toHaveTextContent('ceased clue'))
        // La 2.ª letra de afraid (no la casilla que cruza).
        fireEvent.pointerDown(at(2, 1))
        await waitFor(() => expect(screen.getByTestId('active-clue-text')).toHaveTextContent('afraid clue'))
    });

    // R-#19: pulsar una pista enfoca su primera casilla (lo inverso al resaltado).
    it('focuses the first cell of a clue when the clue is clicked', async () => {
        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);

        const clueTwo = await screen.findByRole('button', { name: /2\. Clue 2/ });
        fireEvent.click(clueTwo);

        await waitFor(() => {
          expect(screen.getByTestId('active-clue')).toHaveTextContent('Clue 2');
        });
        const inputs = screen.getAllByRole('textbox') as HTMLInputElement[];
        const firstOfClueTwo = inputs.find((input) => input.dataset.row === '1' && input.dataset.col === '0');
        expect(firstOfClueTwo).toHaveFocus();
    });

    // R-#19: ‹ › recorren todas las pistas, también las verticales.
    it('navigates across and down clues with the arrows', async () => {
        const mixed = {
          grid: [
            [
              { letter: 'T', number: 1, isBlocked: false, userInput: '', belongsToWords: [1, 2] },
              { letter: 'E', isBlocked: false, userInput: '', belongsToWords: [1] },
            ],
            [
              { letter: 'S', isBlocked: false, userInput: '', belongsToWords: [2] },
              { letter: '', isBlocked: true, userInput: '', belongsToWords: [] },
            ],
          ],
          placements: [
            { word: 'TE', row: 0, col: 0, direction: 'across', number: 1, clue: 'Across one' },
            { word: 'TS', row: 0, col: 0, direction: 'down', number: 2, clue: 'Down two' },
          ],
        };
        vi.mocked(axios.get).mockResolvedValue({ data: mixed } as any)
        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);

        const bar = await screen.findByTestId('active-clue');
        await waitFor(() => {
          expect(bar).toHaveTextContent('Across one');
        })

        fireEvent.click(screen.getByRole('button', { name: 'Next clue' }));
        await waitFor(() => {
          expect(screen.getByTestId('active-clue')).toHaveTextContent('Down two');
        })
        expect(screen.getByTestId('active-clue')).toHaveTextContent('Down');

        fireEvent.click(screen.getByRole('button', { name: 'Previous clue' }));
        await waitFor(() => {
          expect(screen.getByTestId('active-clue')).toHaveTextContent('Across one');
        })
    });

    // R-#19: teclado propio del crucigrama (el del sistema no se abre: inputMode none).
    it('writes and deletes letters with the on-screen keypad', async () => {
        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);

        const inputs = await waitFor(() => {
          const found = screen.getAllByRole('textbox') as HTMLInputElement[]
          expect(found.length).toBeGreaterThan(0)
          return found
        })
        fireEvent.pointerDown(inputs[0].parentElement as HTMLElement)

        const keypad = await screen.findByTestId('crossword-keypad')
        fireEvent.click(within(keypad).getByRole('button', { name: 'A' }))

        await waitFor(() => {
          expect((screen.getAllByRole('textbox')[0] as HTMLInputElement).value).toBe('A')
        })

        fireEvent.click(screen.getByRole('button', { name: 'Delete letter' }))
        await waitFor(() => {
          expect((screen.getAllByRole('textbox')[0] as HTMLInputElement).value).toBe('')
        })

        // R-#19: en inglés no hace falta la Ñ.
        expect(within(keypad).queryByRole('button', { name: 'Ñ' })).not.toBeInTheDocument()
    });

    // R-#314: sin billetera/sesión el crucigrama se puede resolver igual y el aviso
    // prominente dice que todavía no se podrá reclamar la beca.
    it('lets you solve without wallet and says the scholarship cannot be claimed yet', async () => {
        vi.mocked(useAuthAddress).mockReturnValue({
          address: undefined, sessionAddress: undefined, storedAddress: undefined,
          inAppAddress: undefined, isInAppUnlocked: false, isSessionLoading: false,
          isWalletAvailable: false, isWalletCheckComplete: true,
        } as any)
        vi.mocked(useSession).mockReturnValue({ data: null, status: 'unauthenticated' } as any)
        vi.mocked(axios.get).mockImplementation(async (url: string) =>
          String(url).includes('/api/scholarship')
            ? ({ data: { vaultBalance: 10, vaultBalanceSlearn: 0, profileScore: 0 } } as any)
            : ({ data: mockCrosswordData } as any),
        )
        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);

        const inputs = await waitFor(() => {
          const found = screen.getAllByRole('textbox') as HTMLInputElement[]
          expect(found.length).toBeGreaterThan(0)
          return found
        })
        expect(inputs.length).toBe(3)
        const status = await screen.findByTestId('scholarship-status')
        expect(status).toHaveTextContent(/will not be able to claim/i)
        expect(screen.getByTestId('scholarship-missing-wallet')).toBeInTheDocument()
    });

    // R-#314: con billetera local pero sin sesión, el aviso pide iniciar sesión y no
    // se fía del saldo (la ruta autenticada no lo devuelve sin sesión).
    it('asks to sign in when there is a wallet but no session, without claiming the fund is empty', async () => {
        vi.mocked(useSession).mockReturnValue({ data: null, status: 'unauthenticated' } as any)
        vi.mocked(useAuthAddress).mockReturnValue({
          address: '0x1234567890123456789012345678901234567890',
          sessionAddress: undefined,
          storedAddress: '0x1234567890123456789012345678901234567890',
          inAppAddress: undefined, isInAppUnlocked: false, isSessionLoading: false,
          isWalletAvailable: false, isWalletCheckComplete: true,
        } as any)
        vi.mocked(axios.get).mockImplementation(async (url: string) =>
          String(url).includes('/api/scholarship')
            ? ({ data: { vaultBalance: 0, vaultBalanceSlearn: 0, profileScore: 0, message: 'Authentication failed.' } } as any)
            : ({ data: mockCrosswordData } as any),
        )
        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);

        await screen.findByTestId('crossword-grid')
        expect(await screen.findByTestId('scholarship-missing-session')).toBeInTheDocument()
        expect(screen.queryByTestId('scholarship-missing-wallet')).not.toBeInTheDocument()
        expect(screen.queryByTestId('scholarship-missing-funds')).not.toBeInTheDocument()
    });

    // R-#314: con billetera, sesión, fondos en la bóveda y perfil ≥ 50 se anuncia que sí.
    it('announces the scholarship can be claimed when wallet, session, funds and profile are ready', async () => {
        vi.mocked(axios.get).mockImplementation(async (url: string) =>
          String(url).includes('/api/scholarship')
            ? ({ data: { vaultBalance: 10, vaultBalanceSlearn: 0, amountPerGuide: 0.5, amountPerGuideSlearn: 0, profileScore: 80, canSubmit: true } } as any)
            : ({ data: mockCrosswordData } as any),
        )
        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);

        await screen.findByTestId('crossword-grid')
        await waitFor(() => {
          const status = screen.getByTestId('scholarship-status')
          expect(status).toHaveAttribute('data-state', 'claimable')
          expect(status).toHaveTextContent(/will be able to claim/i)
          expect(status.className).toContain('bg-green-100')
        })
    });

    // R-#314: en enfriamiento de 24 h el aviso es azul y dice que no habrá beca.
    it('shows the blue cooldown notice when the student is in the 24h cooldown', async () => {
        vi.mocked(axios.get).mockImplementation(async (url: string) =>
          String(url).includes('/api/scholarship')
            ? ({ data: { vaultBalance: 10, vaultBalanceSlearn: 0, amountPerGuide: 0.5, amountPerGuideSlearn: 0, profileScore: 80, canSubmit: false } } as any)
            : ({ data: mockCrosswordData } as any),
        )
        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);

        await screen.findByTestId('crossword-grid')
        await waitFor(() => {
          const status = screen.getByTestId('scholarship-status')
          expect(status).toHaveAttribute('data-state', 'cooldown')
          expect(status).toHaveTextContent(/24h cooldown period/i)
          expect(status).not.toHaveTextContent(/will be able to claim/i)
          expect(status.className).toContain('bg-blue-100')
        })
    });

    // R-#314: con la bóveda sin fondos suficientes para una beca el aviso es azul y
    // ofrece resolver el crucigrama para practicar y avanzar a la certificación.
    it('shows the blue insufficient-funds notice when the vault cannot pay a scholarship', async () => {
        vi.mocked(axios.get).mockImplementation(async (url: string) =>
          String(url).includes('/api/scholarship')
            ? ({ data: { vaultBalance: 0.2, vaultBalanceSlearn: 0, amountPerGuide: 0, amountPerGuideSlearn: 0, profileScore: 80, canSubmit: false } } as any)
            : ({ data: mockCrosswordData } as any),
        )
        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);

        await screen.findByTestId('crossword-grid')
        await waitFor(() => {
          const status = screen.getByTestId('scholarship-status')
          expect(status).toHaveAttribute('data-state', 'insufficient-funds')
          expect(status).toHaveTextContent(/not enough funds in the vault/i)
          expect(status).toHaveTextContent(/certification/i)
          expect(status).not.toHaveTextContent(/will be able to claim/i)
          expect(status.className).toContain('bg-blue-100')
        })
    });

    // R-#19: junto a "Return to guide" va un enlace a los contenidos del curso.
    it('links back to the course contents next to the guide link', async () => {
        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);

        const link = await screen.findByRole('link', { name: 'Return to course contents' });
        expect(link).toHaveAttribute('href', mockGuideData.coursePath);
        expect(screen.getByRole('link', { name: 'Return to guide' })).toBeInTheDocument();
    });

    // R-#19: cabecera con progreso (diseño de referencia). Cuenta casillas
    // jugables: la negra del mock no debe contar como letra pendiente.
    it('shows a progress header that counts only playable cells', async () => {
        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);

        const progress = await screen.findByTestId('crossword-progress');
        expect(progress).toHaveTextContent('Progress');
        expect(screen.getByTestId('crossword-progress-text')).toHaveTextContent('0 of 3 letters');
        expect(progress).toHaveTextContent('0%');

        const inputs = await waitFor(() => {
          const found = screen.getAllByRole('textbox') as HTMLInputElement[]
          expect(found.length).toBe(3)
          return found
        })
        fireEvent.change(inputs[0], { target: { value: 'A' } })

        await waitFor(() => {
          expect(screen.getByTestId('crossword-progress-text')).toHaveTextContent('1 of 3 letters')
        })
        expect(screen.getByTestId('crossword-progress-text')).toHaveTextContent('33%');
        expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '33');
    });

    it('should show success message on correct submission', async () => {
        vi.mocked(axios.post).mockResolvedValue({ 
            data: { 
                message: 'Correct!', 
                scholarshipResult: '0x123abc',
                mistakesInCW: [] 
            } 
        });

        // Simulate a fully completed grid
        const completedGrid = JSON.parse(JSON.stringify(mockCrosswordData.grid));
        completedGrid[0][0].userInput = 'T';
        completedGrid[0][1].userInput = 'E';
        completedGrid[1][0].userInput = 'S';

        const savedState = {
          grid: completedGrid,
          placements: mockCrosswordData.placements,
          courseId: '1',
          guideId: 1,
        };
        localStorageMock.getItem.mockReturnValueOnce(JSON.stringify(savedState));

        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);
        
        await waitFor(() => {
          const submitButton = screen.getByRole('button', { name: /submit/i });
          expect(submitButton).not.toBeDisabled();
          fireEvent.click(submitButton);
        });

        await waitFor(() => {
            expect(axios.post).toHaveBeenCalled();
            expect(screen.getByText('Correct!')).toBeInTheDocument();
            expect(screen.getByText('0x123abc')).toBeInTheDocument();
            expect(localStorage.removeItem).toHaveBeenCalled();
        });
    });

    // R-#256 §3.3: sin conexión se usa el crucigrama **descargado** de esa guía; el
    // operador reportó el 2026-09-23 que el puzzle descargado caía en "You are
    // offline" porque la página solo mostraba el error de la petición.
    it('uses the downloaded puzzle when the crossword request fails', async () => {
        localStorageMock.getItem.mockReturnValue(null);
        vi.mocked(axios.get).mockRejectedValue(new Error('Network error'));
        offlineCourseMocks.getStoredPuzzle.mockResolvedValue({
          grid: [
            [{ letter: '', number: 1, isBlocked: false, userInput: '', belongsToWords: [1] }],
          ],
          placements: [
            { word: '-', row: 0, col: 0, direction: 'across', number: 1, clue: 'Pista descargada' },
          ],
        });

        render(<Suspense fallback={<div>Loading...</div>}><Page params={mockParams} /></Suspense>);

        await waitFor(() => {
            expect(screen.getAllByText('Pista descargada').length).toBeGreaterThan(0);
        });
    });
  });
});
