# Piratas en Ruinas

1. Extrae el ZIP. Abre la carpeta en VS Code y abre una terminal.
2. Ejecuta `node server.mjs`.
3. Abre http://localhost:3000 en Chrome o Edge. Crea una sala.
4. Abre la misma dirección en otra pestaña e ingresa el código para probar desde la misma PC.
5. En la misma red, tu amigo puede usar http://IP-DE-TU-PC:3000. En Windows, `ipconfig` muestra la dirección IPv4 de tu adaptador. Si Windows pregunta, permite Node.js en tu red privada.
6. Para jugar desde casas distintas, ambos deben abrir la URL de un servidor Node accesible por internet. El paquete aún no está publicado. Para alojarlo, usa `node server.mjs` como comando de inicio. El servidor toma el puerto de la variable PORT si se configura.

Clic derecho navega o fija al rival. Espacio muestra el alcance. Q dispara, W impulsa, E lanza el rayo y R ciega. Los cuatro botones inferiores se usan con clic izquierdo. Gana el primero en hundir al rival dos veces. Las salas son temporales y se pierden al apagar el servidor.
