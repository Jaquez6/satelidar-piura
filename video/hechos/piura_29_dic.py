"""Piura, 29 de diciembre de 2026: casi cuatro bidones de agua por metro cuadrado, y el río en alerta roja. Publicado esa noche.
    python video/hechos/piura_29_dic.py --audio guion.mp3 --arreglos dos_frases.mp3
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import armar

FRASES = [
    "Imagina casi cuatro bidones de agua, en cada metro de tu calle.",
    "Eso cayó en Piura, desde anoche hasta el mediodía.",
    "En un diciembre normal, en todo el mes, no se llena ni medio.",
    "En la tarde, la tormenta creció al este de Piura.",
    "De madrugada, ya cubría gran parte de Piura y Tumbes.",
    "Sobre la ciudad llovió dos veces:",
    "anoche, y otra vez desde las seis de la mañana.",
    "La segunda fue la más fuerte.",
    "Y hoy, el río Piura entró en alerta roja.",
    "Si vives cerca de la ribera, aléjate, y sigue los avisos oficiales.",
]
CAMBIOS = {
    1: "Son setenta y nueve milímetros, los que cayeron en Piura desde anoche hasta el mediodía.",
    8: "Y hoy, el río Piura llegó a mil novecientos metros cúbicos por segundo: alerta roja.",
}
MM, I = 79.2, 499586          # lluvia en 24 h y hora en que empezó (horas desde 1970, UTC): 28 de diciembre, 9 p. m.
la, lo = -5.1945, -80.6328    # estación de Piura

o = armar.opciones(__doc__)
voz = armar.voces(o.audio, FRASES, o.arreglos, CAMBIOS)
if o.arreglos:
    FRASES = [CAMBIOS.get(i, x) for i, x in enumerate(FRASES)]
fr, fin = armar.tiempos(FRASES, voz, extra={0: .25, 2: .25, 3: .35, 4: .55, 5: -.1, 7: .6})
b = [0] + [round(f["ini"] - .3, 3) for f in (fr[1], fr[2], fr[3], fr[5], fr[8])] + [fin]      # dónde cambia cada escena
bid = MM / 20
dur = [len(a) / 48000 for a in voz]
F = "Fuente: estaciones de Senamhi"
dib = [dict(escena='calle',ini=b[0],fin=b[1],datos=dict(bidones=bid,texto=['Casi cuatro bidones de agua.','En cada metro de tu calle.'],nota='Dibujo referencial: bidones de 20 litros por metro cuadrado')),
 dict(escena='suma',ini=b[1],fin=b[2],datos=dict(bidones=bid,mm='79 mm',texto=['Cayeron en Piura','desde anoche hasta el mediodía.'],nota='Dibujo referencial: bidones de 20 litros por metro cuadrado',fuente=F)),
 dict(escena='normal',ini=b[2],fin=b[3],datos=dict(bidones=bid,normal=9/20,cifras=['9 mm','79 mm'],texto=['Un diciembre normal','no llena ni medio.'],izquierda=['Todo diciembre,','en un año normal'],derecha=['De anoche','a hoy al mediodía'],fuente=F)),
 dict(escena='mapa',ini=b[3],fin=b[4],mapa=dict(nubes='infrarrojo',radarDesde=999,hora=[[b[3],I-4],[fr[4]['ini']-.2,I-1],[b[4]+.5,I+7.4]]),datos=dict(textos=[
   dict(ini=fr[3]['ini']-.1,fin=fr[4]['ini']-.1,texto=['En la tarde, la tormenta','creció al este de Piura.']),dict(ini=fr[4]['ini']-.1,fin=b[4],texto=['De madrugada, ya cubría gran','parte de Piura y Tumbes.'])])),
 dict(escena='mapa',ini=b[4],fin=b[5],mapa=dict(nubes='azul',radarDesde=-9,hora=[[b[4],I-.7],[fr[6]['ini']+.1,I+4.2],[fr[6]['ini']+1,I+9.2],[fr[6]['fin'],I+10.5],[b[5]+.5,I+12.8]]),datos=dict(textos=[
   dict(ini=fr[5]['ini']-.1,fin=fr[7]['ini']-.1,texto=['Sobre la ciudad llovió dos veces:','anoche, y desde las 6 a. m.']),dict(ini=fr[7]['ini']-.1,fin=b[5],texto=['La segunda fue','la más fuerte.'])])),
 dict(escena='rio',ini=b[5],fin=fin,datos=dict(queda=1,sube=round(fr[8]['ini']-b[5]+dur[8]*.55,2),umbrales=[900,1300,1900],serie=[['28 dic, 6 p. m.',1349],['28 dic, 8 p. m.',1419],['28 dic, 10 p. m.',1476],['29 dic, 12 a. m.',1530],['29 dic, 2 a. m.',1641],['29 dic, 4 a. m.',1697],['29 dic, 6 a. m.',1742],['29 dic, 8 a. m.',1765],['29 dic, 10 a. m.',1824],['29 dic, 12 p. m.',1824],['29 dic, 2 p. m.',1872],['29 dic, 4 p. m.',1900]],
   lugar='Puente Sánchez Cerro',texto=['El río Piura llegó','a alerta roja.'],consejo=['Si vives cerca de la ribera, aléjate.','El COER pide evacuar las zonas bajas.'],cuando=round(fr[9]['ini']-b[5]-.1,3),nota='Dibujo referencial',fuente='Fuente: Proyecto Especial Chira Piura y COER Piura'))]
plan = dict(fps=armar.FPS, dura=fin, frases=fr, carteles=[], lugares=[["Piura", la, lo]], salto=None, abre=b[3], dibujos=dib, sinEstaciones=True,
            hora=[[0, 0]], camara=[[-1, -5.17, -80.63, 0], [b[4] + .6, -5.17, -80.63, 0], [b[5] + .6, la - .02, lo, .85], [fin + 1, la - .02, lo, .9]])
armar.armar(o, plan, voz, I - 6, fotos=[b[1] + 1.8, b[3] - .5, b[3] + 3, b[4] - 1, b[4] + 3, b[5] - .5, b[5] + 3, fin - 1])
