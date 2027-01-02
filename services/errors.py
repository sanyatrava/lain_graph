class InvestigationNotFound(Exception):
    """Расследование с таким id не существует"""


class InvestigationAlreadyExists(Exception):
    """Указанный домен уже является корнем сохранённого расследования"""
