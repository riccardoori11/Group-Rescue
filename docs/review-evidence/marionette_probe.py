import socket, json

class Marionette:
    def __init__(self):
        self.s = socket.create_connection(('127.0.0.1', 2828), timeout=20)
        self.s.settimeout(30)
        self.i = 0
        self.hello = self.read()
    def read(self):
        n = b''
        while not n.endswith(b':'):
            n += self.s.recv(1)
        length = int(n[:-1]); data = b''
        while len(data) < length:
            part = self.s.recv(length-len(data))
            if not part: raise EOFError()
            data += part
        return json.loads(data)
    def call(self, name, params={}):
        self.i += 1
        raw = json.dumps([0, self.i, name, params]).encode()
        self.s.sendall(str(len(raw)).encode()+b':'+raw)
        result = self.read()
        if result[2]: raise RuntimeError(result[2])
        return result[3]
    def execute(self, script, args=[]):
        return self.call('WebDriver:ExecuteScript', {'script': script, 'args': args, 'newSandbox': True, 'sandbox':'default'})

if __name__ == '__main__':
    m = Marionette()
    print('hello',m.hello)
    print('session',m.call('WebDriver:NewSession', {'capabilities':{}}))
    print('chrome',m.call('Marionette:SetContext', {'value':'chrome'}))
    print('info',m.execute('return {version:Services.appinfo.version,build:Services.appinfo.appBuildID,os:Services.appinfo.OS,source:Services.appinfo.sourceURL,profile:Services.dirsvc.get("ProfD",Ci.nsIFile).path};'))
    m.call('WebDriver:DeleteSession')
