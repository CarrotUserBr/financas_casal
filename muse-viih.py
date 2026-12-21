#!/usr/bin/env python3
"""Lança gastos da Viih no app Finanças do Casal, autenticando como ela.

Uso (o PIN nunca fica salvo em arquivo; passe pela variável FC_PIN só
durante o comando, ou digite quando o script pedir):
  FC_PIN=1234 python3 muse-viih.py contas
  FC_PIN=1234 python3 muse-viih.py listar
  FC_PIN=1234 python3 muse-viih.py lancar --descricao "Mercado" \
      --valor 152,30 --data 2026-12-20 --categoria Alimentação \
      --local conjunta --escopo casa --status pago

Só usa a chave pública (publishable) do app + o PIN da Viih. O banco
(RLS) garante que ela só enxerga a conta conjunta e as pessoais dela —
nunca as pessoais do Pablo. Escopo "empresa" é bloqueado aqui.
"""
import argparse, getpass, hashlib, json, os, sys, urllib.request, urllib.error
from datetime import date

SUPABASE_URL = "https://vsynebbxtonblnqcuhwh.supabase.co"
SUPABASE_KEY = "sb_publishable_wUMFRYom0pc-LvZQkGL5lw_ELnpKcO5"  # pública por design
PERSON = "viih"
CATEGORIES = ["Moradia", "Alimentação", "Transporte", "Saúde", "Lazer",
              "Assinaturas", "Compras", "Trabalho", "Outros"]

def req(method, path, token=None, body=None, extra=None):
    headers = {"apikey": SUPABASE_KEY, "Content-Type": "application/json",
               "Accept-Encoding": "identity", "Connection": "close",
               "Authorization": "Bearer " + (token or SUPABASE_KEY)}
    if extra: headers.update(extra)
    # Login e leitura podem repetir; escrita, não (evita duplicar lançamento).
    attempts = 3 if method == "GET" or path.startswith("/auth/") else 1
    for i in range(attempts):
        r = urllib.request.Request(SUPABASE_URL + path, method=method, headers=headers,
                                   data=json.dumps(body).encode() if body is not None else None)
        try:
            with urllib.request.urlopen(r, timeout=30) as resp:
                text = resp.read().decode()
                return json.loads(text) if text else None
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")[:300]
            raise SystemExit(f"Erro {e.code} em {path}: {detail}")
        except Exception:
            if i == attempts - 1: raise
    return None

def login(pin):
    derived = hashlib.sha256(f"financas-casal:v2:{PERSON}:{pin}".encode()).hexdigest()
    res = req("POST", "/auth/v1/token?grant_type=password",
              body={"email": f"{PERSON}@financas-casal.invalid", "password": derived})
    if not res or not res.get("access_token"):
        raise SystemExit("Não deu pra entrar. PIN incorreto ou ainda não definido no app?")
    return res["access_token"]

def accounts(token):
    return req("GET", "/rest/v1/fc_accounts?select=*&order=sort.asc,created_at.asc", token)

def pick_account(list_, local):
    local = (local or "").strip().lower()
    active = [a for a in list_ if a.get("active") is not False]
    aliases = {"conjunta-banco": (None, "banco"), "conjunta-maos": (None, "maos"),
               "conjunta-mãos": (None, "maos"), "pessoal-banco": (PERSON, "banco"),
               "pessoal-maos": (PERSON, "maos"), "pessoal-mãos": (PERSON, "maos"),
               "meu-banco": (PERSON, "banco"), "meu-pix": (PERSON, "banco")}
    if local in aliases:
        owner, kind = aliases[local]
        cands = [a for a in active if a.get("owner_person") == owner and a["kind"] == kind]
    elif local in ("conjunta", "casa"):
        cands = [a for a in active if not a.get("owner_person") and a["kind"] != "cartao"]
    elif local in ("pessoal", "minha", "viih"):
        cands = [a for a in active if a.get("owner_person") == PERSON and a["kind"] != "cartao"]
    elif local in ("maos", "mãos", "dinheiro"):
        cands = [a for a in active if a["kind"] == "maos"]
    elif local in ("banco", "pix"):
        cands = [a for a in active if a["kind"] == "banco"]
    else:
        cands = [a for a in active if local in a["name"].lower()
                 or local in (a.get("bank") or "").lower()]
    if len(cands) != 1:
        names = "; ".join(f"{a['name']} ({a['kind']}, "
                          f"{'conjunta' if not a.get('owner_person') else a['owner_person']})"
                          for a in active)
        raise SystemExit(f"Local '{local}' ambíguo ou não encontrado. Locais visíveis: {names}. "
                         "Pergunte à Viih qual é, sem chutar.")
    return cands[0]

def parse_valor(v):
    s = str(v).replace("R$", "").strip()
    if "," in s: s = s.replace(".", "").replace(",", ".")
    return round(float(s), 2)

def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("contas")
    sub.add_parser("listar")
    l = sub.add_parser("lancar")
    l.add_argument("--descricao", required=True)
    l.add_argument("--valor", required=True)
    l.add_argument("--data", default=date.today().isoformat())
    l.add_argument("--categoria", default="Outros", choices=CATEGORIES)
    l.add_argument("--local", required=True,
                   help="conjunta | pessoal | maos | banco | trecho do nome/banco")
    l.add_argument("--escopo", default=None, choices=["casa", "pessoal"],
                   help="padrão: casa na conjunta, pessoal na conta dela")
    l.add_argument("--status", default="pago", choices=["pago", "pendente"])
    l.add_argument("--tipo", default="gasto", choices=["gasto", "receita"])
    l.add_argument("--forcar", action="store_true", help="lança mesmo se parecer duplicado")
    a = p.parse_args()

    pin = os.environ.get("FC_PIN") or getpass.getpass("PIN da Viih: ")
    if not pin.isdigit() or not 4 <= len(pin) <= 6:
        raise SystemExit("PIN precisa ter de 4 a 6 números.")
    token = login(pin)

    if a.cmd == "contas":
        for acc in accounts(token):
            dono = "conjunta" if not acc.get("owner_person") else acc["owner_person"]
            print(f"- {acc['name']} | {acc['kind']} | {dono}"
                  + (f" | banco: {acc['bank']}" if acc.get("bank") else ""))
        return
    if a.cmd == "listar":
        tx = req("GET", "/rest/v1/fc_transactions?select=description,amount,date,status,scope,category"
                        "&order=date.desc,created_at.desc&limit=20", token)
        for t in tx:
            print(f"{t['date']}  R$ {float(t['amount']):.2f}  {t['description']}  "
                  f"[{t['category']}/{t['scope']}/{t['status']}]")
        return

    acc = pick_account(accounts(token), a.local)
    valor = parse_valor(a.valor)
    if valor <= 0: raise SystemExit("Valor precisa ser maior que zero.")
    escopo = a.escopo or ("casa" if not acc.get("owner_person") else "pessoal")
    if acc.get("owner_person") == PERSON and escopo == "casa":
        pass  # gasto da casa pago do bolso dela: permitido, mas confirme com ela antes
    # Duplicidade: mesmo local, valor, data e descrição parecida.
    recentes = req("GET", f"/rest/v1/fc_transactions?select=description,amount,date"
                          f"&account_id=eq.{acc['id']}&date=eq.{a.data}"
                          f"&amount=eq.{valor:.2f}", token)
    dup = [t for t in recentes
           if a.descricao.strip().lower() in t["description"].lower()
           or t["description"].strip().lower() in a.descricao.strip().lower()]
    if dup and not a.forcar:
        raise SystemExit(f"Parece duplicado: já existe '{dup[0]['description']}' de "
                         f"R$ {valor:.2f} em {a.data} nesse local. Confirme com a Viih; "
                         "se for outro lançamento mesmo, rode de novo com --forcar.")
    payload = {"account_id": acc["id"], "type": a.tipo, "scope": escopo,
               "description": a.descricao.strip(), "amount": valor,
               "category": a.categoria, "date": a.data, "status": a.status,
               "is_transfer": False, "transfer_group": None,
               "reimbursed": False, "created_by": PERSON}
    req("POST", "/rest/v1/fc_transactions", token, payload,
        {"Prefer": "return=minimal"})
    t = payload
    print(f"Lançado: {t['description']} — R$ {float(t['amount']):.2f} em {t['date']}, "
          f"local '{acc['name']}', escopo {escopo}, status {a.status}.")

if __name__ == "__main__":
    main()
