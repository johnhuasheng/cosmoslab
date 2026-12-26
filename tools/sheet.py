import sys
from PIL import Image
o,c=sys.argv[1],int(sys.argv[2]);I=[Image.open(f'/tmp/shots/{n}.png').convert('RGB') for n in sys.argv[3:]]
w,h=I[0].size;r=-(-len(I)//c);S=Image.new('RGB',(w*c,h*r))
for i,m in enumerate(I):S.paste(m.resize((w,h)),(i%c*w,i//c*h))
S.save(f'/tmp/shots/{o}.jpg',quality=88)
