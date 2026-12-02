"""Real WebGPU benchmark: 100 synthetic business commands per model.

Run: py scripts/benchmark_voice_models.py --model 0.8b
     py scripts/benchmark_voice_models.py --model 2b
Use --limit for a smoke test. Output is checkpointed after each inference.
The benchmark never calls a mutation API or uses customer records.
"""
import argparse
import json
import os
import pathlib
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]

def node_eval(js, data=None):
    result = subprocess.run(["node", "-e", js], cwd=ROOT,
                            input=json.dumps(data, ensure_ascii=True), encoding="utf-8",
                            capture_output=True, check=True)
    return json.loads(result.stdout)

def corpus():
    products = ["Rice","Milk","Tea","Sugar","Soap","Flour","Coffee","Juice","Salt","Oil"]
    # Ten cases per product. Balanced language assignment: 34 English, 33 Hindi, 33 Kannada.
    templates = [
        ("restock {n} {p}", "Please add {n} units of {p} back into stock.", "{p} के {n} यूनिट फिर से स्टॉक में डालो", "{p} ಅನ್ನು ಮತ್ತೆ {n} ಯೂನಿಟ್ ಸ್ಟಾಕ್‌ಗೆ ಸೇರಿಸಿ"),
        ("bill {n} {p}", "Put {n} units of {p} on the customer's bill.", "ग्राहक के बिल में {p} के {n} यूनिट जोड़ो", "ಗ್ರಾಹಕರ ಬಿಲ್‌ಗೆ {p} {n} ಯೂನಿಟ್ ಸೇರಿಸಿ"),
        ("add {n} {p} at {v} rupees each", "Create a new product {p}, {n} units, selling price {v} rupees each.", "नया उत्पाद {p}, {n} यूनिट, हर एक की बिक्री कीमत {v} रुपये", "ಹೊಸ ಉತ್ಪನ್ನ {p}, {n} ಯೂನಿಟ್, ಒಂದಕ್ಕೆ {v} ರೂಪಾಯಿ ಮಾರಾಟ ಬೆಲೆ"),
        ("change price of {p} to {v}", "Update the selling price of {p} to {v} rupees.", "{p} की बिक्री कीमत {v} रुपये कर दो", "{p} ಮಾರಾಟ ಬೆಲೆಯನ್ನು {v} ರೂಪಾಯಿಗೆ ಬದಲಿಸಿ"),
        ("change cost of {p} to {v}", "Set the purchase cost of {p} to {v} rupees.", "{p} की खरीद लागत {v} रुपये कर दो", "{p} ಖರೀದಿ ವೆಚ್ಚವನ್ನು {v} ರೂಪಾಯಿಗೆ ಬದಲಿಸಿ"),
        ("set stock of {p} to {n}", "Set total stock of {p} to exactly {n}.", "{p} का कुल स्टॉक ठीक {n} कर दो", "{p} ಒಟ್ಟು ಸ್ಟಾಕ್ ನಿಖರವಾಗಿ {n} ಮಾಡಿ"),
        ("change threshold of {p} to {n}", "Make the low-stock threshold for {p} {n}.", "{p} की कम स्टॉक चेतावनी सीमा {n} कर दो", "{p} ಕಡಿಮೆ ಸ್ಟಾಕ್ ಮಿತಿಯನ್ನು {n} ಮಾಡಿ"),
        ("stock of {p}", "How many {p} units are in stock?", "{p} का स्टॉक कितना है?", "{p} ಸ್ಟಾಕ್ ಎಷ್ಟು ಇದೆ?"),
        ("rename {p} to Premium {p}", "Rename the product {p} to Premium {p}.", "{p} का नाम Premium {p} कर दो", "{p} ಹೆಸರನ್ನು Premium {p} ಎಂದು ಬದಲಿಸಿ"),
        ("delete product {p}", "Remove the product {p} from inventory.", "{p} उत्पाद को इन्वेंटरी से हटाओ", "{p} ಉತ್ಪನ್ನವನ್ನು ಇನ್ವೆಂಟರಿಯಿಂದ ತೆಗೆದುಹಾಕಿ"),
    ]
    rows = []
    for index, (expected, *prompts) in enumerate(templates):
        for j, product in enumerate(products):
            i = index * len(products) + j
            lang = i % 3
            args = dict(p=product,n=j+2,v=20+3*j)
            rows.append(dict(id=i+1,language=["en","hi","kn"][lang],
                             prompt=prompts[lang].format(**args),expected=expected.format(**args)))
    # Interleave operations and languages in limited smoke runs.
    return [rows[i*10+j] for j in range(10) for i in range(10)]

def score(raw, expected):
    js = """
    const fs=require('fs');
    const {parseAgent,parseModel}=require('./frontend/voice_agent.js');
    const x=JSON.parse(fs.readFileSync(0,'utf8'));
    try {
      const a=parseModel(x.raw), b=parseAgent(x.expected);
      const normalize = p => {
        const result={...p};
        if(result.name)result.name=result.name.toLowerCase();
        if(typeof result.value==='string')result.value=result.value.toLowerCase();
        if(result.transcript)result.transcript=result.transcript.toLowerCase().replace(/\\s+/g,' ').trim();
        return result;
      };
      process.stdout.write(JSON.stringify({valid:true,correct:require('util').isDeepStrictEqual(normalize(a),normalize(b)),actual:a}));
    } catch(e) {
      process.stdout.write(JSON.stringify({valid:false,correct:false,error:e.message}));
    }
    """
    return node_eval(js,dict(raw=raw,expected=expected))

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--model",choices=["0.8b","2b"],required=True)
    parser.add_argument("--limit",type=int,default=100)
    parser.add_argument("--output",type=pathlib.Path)
    args=parser.parse_args()
    if not 1<=args.limit<=100: parser.error("limit must be 1–100")
    rows=corpus()[:args.limit]
    output=args.output or ROOT/"artifacts"/f"voice-model-{args.model}-results.json"
    output.parent.mkdir(parents=True,exist_ok=True)
    instruction=node_eval("console.log(JSON.stringify(require('./frontend/voice_agent.js').AGENT_INSTRUCTION))")
    report={"model":args.model,"target":len(rows),"completed":0,"correct":0,"results":[]}
    def save():
        output.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding="utf-8")
    save()
    with tempfile.TemporaryDirectory(prefix="inven-bench-") as tmp:
        env=dict(os.environ)
        for key in ("DATABASE_URL","RENDER_SERVICE_ID"): env.pop(key,None)
        env["INVENTRACK_DB"]=str(pathlib.Path(tmp)/"bench.sqlite3")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            port=sock.getsockname()[1]
        url=f"http://127.0.0.1:{port}"
        server=subprocess.Popen([sys.executable,"-m","uvicorn","backend.app:app","--host","127.0.0.1","--port",str(port)],cwd=ROOT,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        try:
            for _ in range(100):
                if server.poll() is not None: raise RuntimeError("server exited")
                try:
                    urllib.request.urlopen(url+"/api/health",timeout=1).close()
                    break
                except OSError: time.sleep(.2)
            else: raise RuntimeError("server unavailable")
            with sync_playwright() as p:
                browser=p.chromium.launch(channel="msedge",headless=True)
                try:
                    page=browser.new_page()
                    page.goto(url,wait_until="domcontentloaded")
                    page.wait_for_function("Boolean(window.invenQwen)")
                    if not page.evaluate("async()=>!!(navigator.gpu && await navigator.gpu.requestAdapter())"): raise RuntimeError("WebGPU adapter unavailable")
                    page.evaluate("(key)=>window.invenQwen.selectModel(key)",args.model)
                    started=time.monotonic()
                    page.evaluate("()=>window.invenQwen.load()")
                    report["load_seconds"]=round(time.monotonic()-started,2)
                    print(f"Model loaded in {report['load_seconds']} seconds",flush=True)
                    save()
                    for row in rows:
                        start=time.monotonic()
                        result=dict(row)
                        try:
                            reply=page.evaluate("([instruction,prompt])=>window.invenQwen.generate(instruction,prompt)",[instruction,row["prompt"]])
                            result.update(score(reply,row["expected"]),raw=reply)
                        except Exception as e:
                            result.update(valid=False,correct=False,error=str(e)[:500])
                        result["seconds"]=round(time.monotonic()-start,2)
                        report["results"].append(result)
                        report["completed"]+=1
                        report["correct"]+=int(result["correct"])
                        save()
                        print(f"{report['completed']}/{len(rows)}: {row['language']} {'PASS' if result['correct'] else 'FAIL'} {result['seconds']}s",flush=True)
                finally:
                    browser.close()
        finally:
            server.terminate()
            server.wait(timeout=10)
    print(f"{report['correct']}/{report['completed']} exact validated plans",flush=True)

if __name__=="__main__":
    main()
