"""Testy analizatora na czterech modelach o znanym wyniku (te same co w raporcie walidacji).
Uruchomienie: python3 test_check.py  (albo pytest)"""
from pathlib import Path
from check import analyse

DIR = Path(__file__).parent / 'testy_skryptu'
problems = lambda f: {p[0] for p in analyse(str(DIR / f))['problems']}

def test_xor_and_zakleszczenie(): assert 'zakleszczenie' in problems('xor_and.bpmn')
def test_and_xor_zwielokrotnienie(): assert 'zwielokrotnienie tokenu' in problems('and_xor.bpmn')
def test_petla_bez_wyjscia(): assert 'brak możliwości zakończenia' in problems('petla.bpmn')
def test_poprawny_model(): assert problems('ok.bpmn') == set()

if __name__ == '__main__':
    for name, fn in list(globals().items()):
        if name.startswith('test_'): fn(); print('OK', name)
