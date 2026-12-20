#!/usr/bin/env python3
"""Add the bot guard to every newsletter signup form, and set the Turnstile site key.

Why (20 December 2026): a bot was typing strangers' addresses into the signup
form. functions/_lib/bot-guard.js explains the checks; this script puts the
browser half of them on every page that carries the form:

  * a hidden trap field named "website" that people never see or reach,
  * the time the page had been open when the form was sent ("elapsed"),
  * an empty box for Cloudflare Turnstile, loaded only after the visitor clicks
    into the email field, and only once a site key is set below. A visitor who
    never signs up never loads anything from Cloudflare's challenge service.

Safe to run again: a page that already has the guard is left alone, apart from
the site key, which is rewritten to whatever --sitekey says.

    python3 scripts/subscribe_guard.py                     # add the guard
    python3 scripts/subscribe_guard.py --sitekey 0x4AAA... # switch Turnstile on
    python3 scripts/subscribe_guard.py --sitekey ""        # switch it off again

Switching Turnstile on is two steps, in this order: run this with the site key
and push, then add TURNSTILE_SECRET_KEY in Pages and redeploy. The other order
would turn away every signup until the pages caught up.
"""
import argparse
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
MARK = 'kys-guard'

HP = (
    '\n        <div class="sub-hp" aria-hidden="true" '
    'style="position:absolute;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden">'
    '<label for="subWebsite">Leave this field empty</label>'
    '<input type="text" id="subWebsite" name="website" tabindex="-1" autocomplete="off" value=""></div>'
)
BOX = '\n      <div id="subChallenge" class="sub-challenge" style="margin-top:12px"></div><!-- kys-guard -->'

SETUP = (
    "\n  /* kys-guard (20 Dec 2026): trap field, time on page, and Turnstile once a"
    " site key is set. See functions/_lib/bot-guard.js. */"
    "\n  var started=Date.now(),trap=document.getElementById('subWebsite'),"
    "tsBox=document.getElementById('subChallenge'),tsToken='',tsLoaded=false,"
    "tsKey='%s'/*kys-turnstile-sitekey*/;"
    "\n  function tsLoad(){"
    "if(!tsKey||tsLoaded||!tsBox)return;tsLoaded=true;"
    "window.kysTsReady=function(){window.turnstile.render(tsBox,{sitekey:tsKey,size:'flexible',"
    "callback:function(t){tsToken=t;},'expired-callback':function(){tsToken='';},"
    "'error-callback':function(){tsToken='';}});};"
    "var s=document.createElement('script');"
    "s.src='https://challenges.cloudflare.com/turnstile/v0/api.js?onload=kysTsReady&render=explicit';"
    "s.async=true;document.head.appendChild(s);}"
    "\n  function tsReset(){tsToken='';if(window.turnstile&&tsBox&&tsLoaded){try{window.turnstile.reset(tsBox);}catch(e){}}}"
    "\n  email.addEventListener('focus',tsLoad);"
)
WAIT = (
    "if(tsKey&&!tsToken){tsLoad();"
    "fail('One moment: a quick check that you are not a bot is running below. Press the button again when it shows a tick.');"
    "return;}\n    "
)
BODY_OLD = "body:JSON.stringify({email:value})"
BODY_NEW = ("body:JSON.stringify({email:value,website:trap?trap.value:'',"
            "elapsed:Date.now()-started,turnstile:tsToken})")
CHALLENGE = ("else if(data&&data.error==='challenge'){tsReset();"
             "fail('The check that you are not a bot did not go through. Please try again.');} ")

KEY_RX = re.compile(r"tsKey='[^']*'/\*kys-turnstile-sitekey\*/")


def once(html, needle, path):
    n = html.count(needle)
    if n != 1:
        sys.exit(f'{path}: expected exactly one {needle!r}, found {n}')


def guard(html, path, key):
    if MARK not in html:
        email_end = 'aria-label="Your email address">'
        for needle in (email_end, "done=document.getElementById('subDone');", BODY_OLD,
                       "msg.style.display='none';", "else if(data&&data.error==='rate_limited'){"):
            once(html, needle, path)
        html = html.replace(email_end, email_end + HP, 1)
        start = html.index('id="subscribeForm"')
        end = html.index('</form>', start) + len('</form>')
        html = html[:end] + BOX + html[end:]
        html = html.replace("done=document.getElementById('subDone');",
                            "done=document.getElementById('subDone');" + SETUP % '', 1)
        html = html.replace("msg.style.display='none';", WAIT + "msg.style.display='none';", 1)
        html = html.replace(BODY_OLD, BODY_NEW, 1)
        html = html.replace("else if(data&&data.error==='rate_limited'){",
                            CHALLENGE + "else if(data&&data.error==='rate_limited'){", 1)
    if key is not None:
        once(html, 'kys-turnstile-sitekey', path)
        html = KEY_RX.sub(f"tsKey='{key}'/*kys-turnstile-sitekey*/", html)
    return html


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--sitekey', default=None,
                    help='Turnstile site key (public). Empty string switches Turnstile off.')
    args = ap.parse_args()
    if args.sitekey and not re.fullmatch(r'[0-9A-Za-z_-]{10,80}', args.sitekey):
        sys.exit('That does not look like a Turnstile site key.')

    changed = 0
    pages = sorted(p for p in ROOT.rglob('*.html')
                   if '.git' not in p.parts and 'id="subscribeForm"' in p.read_text(encoding='utf-8'))
    for p in pages:
        old = p.read_text(encoding='utf-8')
        new = guard(old, p.relative_to(ROOT), args.sitekey)
        if new != old:
            p.write_text(new, encoding='utf-8')
            changed += 1
    print(f'signup forms found: {len(pages)}, pages changed: {changed}')


if __name__ == '__main__':
    main()
