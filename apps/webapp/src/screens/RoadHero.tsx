import { memo } from 'react';

/** Маскот «Дороги». Нарисован в координатах 640×640; центр ступней — (334, 634). */
export const RoadHero = memo(function RoadHero() {
  return (
    <>
      <defs>
        <linearGradient id="rh-F" x2="0" y2="1">
          <stop stopColor="#f3d3ad" />
          <stop offset=".35" stopColor="#f8dcbc" />
          <stop offset="1" stopColor="#f3c898" />
        </linearGradient>
        <linearGradient id="rh-M" x2="0" y2="1">
          <stop stopColor="#efc292" />
          <stop offset="1" stopColor="#d9a067" />
        </linearGradient>
        <linearGradient id="rh-H" x2="0" y2="1">
          <stop stopColor="#4a2c20" />
          <stop offset=".6" stopColor="#412519" />
          <stop offset="1" stopColor="#1f110a" />
        </linearGradient>
        <radialGradient id="rh-E" cx=".4" cy=".35">
          <stop stopColor="#e2e4e6" />
          <stop offset=".55" stopColor="#a0a4aa" />
          <stop offset="1" stopColor="#3a3f48" stopOpacity=".2" />
        </radialGradient>
        <linearGradient id="rh-G" x2="0" y2="1">
          <stop stopColor="#6b6967" />
          <stop offset="1" stopColor="#383635" />
        </linearGradient>
        <linearGradient id="rh-C" x2="1">
          <stop stopColor="#454345" />
          <stop offset="1" stopColor="#2b292b" />
        </linearGradient>
        <linearGradient id="rh-R" x2="0" y2="1">
          <stop stopColor="#bb7a60" />
          <stop offset="1" stopColor="#874f3d" />
        </linearGradient>
        <linearGradient id="rh-A" x2="0" y2="1">
          <stop stopColor="#f3c494" />
          <stop offset="1" stopColor="#e6a66d" />
        </linearGradient>
      </defs>
      <g className="rh-breathe">
        <g className="rh-capeL">
          <path d="M250 398Q212 425 213 475Q217 522 252 546L275 520L282 432L272 400Z" fill="url(#rh-C)" stroke="#0b0a0b" strokeWidth="6" strokeLinejoin="round" />
          <path d="M236 414Q213 440 222 495" fill="none" stroke="#5b595a" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M276 415Q262 450 262 500L285 480V425Z" fill="#141314" />
        </g>
        <g className="rh-capeR">
          <path d="M398 385Q425 440 470 462Q519 480 519 520Q511 546 518 573Q500 577 490 556Q482 526 460 519Q430 505 400 480Z" fill="url(#rh-C)" stroke="#0b0a0b" strokeWidth="6" strokeLinejoin="round" />
          <path d="M502 494Q518 516 512 536Q508 552 512 566" fill="none" stroke="#5b595a" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M420 482Q465 505 482 518Q492 530 497 556" fill="none" stroke="#0b0a0b" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      </g>
      <path d="M266 462H406V505H262Z" fill="#0b0a0b" />
      <g transform="translate(668 0) scale(-1 1)">
        <path d="M343 526H404L413 575L411 600H351L346 575Z" fill="#0b0a0b" />
        <path d="M333 498Q362 497 394 486L402 528H348Q345 514 333 498Z" fill="url(#rh-G)" stroke="#0b0a0b" strokeWidth="6" strokeLinejoin="round" />
        <path d="M389 484L398 480L400 505L392 510Z" fill="#0b0a0b" />
        <path d="M396 482L405 480L406 499L398 501Z" fill="#77757a" />
        <path d="M396 511L405 508L404 526L396 527Z" fill="#6a686c" />
        <ellipse cx="377" cy="543" rx="22" ry="7" fill="#393737" />
        <path d="M356 549Q380 556 401 543" fill="none" stroke="#7a7775" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M359 566Q382 572 402 563" fill="none" stroke="#7a7775" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M356 578Q384 572 408 577L405 584Q384 578 358 588Z" fill="#393737" />
        <path d="M349 618Q350 588 386 581Q423 585 425 609Q424 633 386 634Q352 634 349 618Z" fill="#343333" stroke="#0b0a0b" strokeWidth="3" />
        <ellipse cx="386" cy="603" rx="34" ry="21" fill="#0b0a0b" />
        <ellipse cx="388" cy="605" rx="27" ry="13" fill="url(#rh-G)" />
      </g>
      <path d="M343 526H404L413 575L411 600H351L346 575Z" fill="#0b0a0b" />
      <path d="M333 498Q362 497 394 486L402 528H348Q345 514 333 498Z" fill="url(#rh-G)" stroke="#0b0a0b" strokeWidth="6" strokeLinejoin="round" />
      <path d="M389 484L398 480L400 505L392 510Z" fill="#0b0a0b" />
      <path d="M396 482L405 480L406 499L398 501Z" fill="#77757a" />
      <path d="M396 511L405 508L404 526L396 527Z" fill="#6a686c" />
      <ellipse cx="377" cy="543" rx="22" ry="7" fill="#393737" />
      <path d="M356 549Q380 556 401 543" fill="none" stroke="#7a7775" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M359 566Q382 572 402 563" fill="none" stroke="#7a7775" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M356 578Q384 572 408 577L405 584Q384 578 358 588Z" fill="#393737" />
      <path d="M349 618Q350 588 386 581Q423 585 425 609Q424 633 386 634Q352 634 349 618Z" fill="#343333" stroke="#0b0a0b" strokeWidth="3" />
      <ellipse cx="386" cy="603" rx="34" ry="21" fill="#0b0a0b" />
      <ellipse cx="388" cy="605" rx="27" ry="13" fill="url(#rh-G)" />
      <g className="rh-breathe">
        <path d="M258 335L271 406L285 432Q340 440 399 424L410 378L425 335Z" fill="#c08a4d" />
        <path d="M270 340L286 404L296 428Q340 433 386 423L397 380L408 335Z" fill="#f3cb9c" />
        <path d="M285 395L300 425Q340 430 382 420L392 385L330 380Z" fill="#f9dfbe" opacity=".8" />
        <path d="M319 411Q323 398 335 396V389Q339 385 343 389V396Q358 398 362 408Q350 403 340 402Q330 404 319 411Z" fill="#d8a066" />
        <path d="M326 424Q331 415 338 414V411Q342 407 346 411V414Q357 415 361 421Q343 426 326 424Z" fill="#d8a066" />
        <path d="M364 382L404 378" fill="none" stroke="#c08a4d" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M283 431Q340 441 399 422L410 446L412 482Q350 488 295 470L270 482L262 480Z" fill="#0b0a0b" />
        <path d="M260 481L288 456Q328 482 409 467L403 479Q330 500 260 484Z" fill="url(#rh-G)" stroke="#0b0a0b" strokeWidth="6" strokeLinejoin="round" />
        <circle cx="306" cy="445" r="2.8" fill="#7b777e" />
        <circle cx="320" cy="445" r="2.8" fill="#7b777e" />
        <circle cx="334" cy="444" r="2.8" fill="#7b777e" />
        <circle cx="348" cy="443" r="2.8" fill="#7b777e" />
        <circle cx="363" cy="441" r="2.8" fill="#7b777e" />
        <circle cx="378" cy="439" r="2.8" fill="#7b777e" />
        <path d="M377 452L396 446L403 457L383 462Z" fill="#85828a" />
        <path d="M308 461Q330 459 349 455Q336 466 320 465Z" fill="#6a676b" />
        <path d="M352 466L366 454L372 464Z" fill="#6a676b" />
        <g className="rh-head">
          <path d="M158 199Q142 210 145 232Q150 256 169 265L178 200Z" fill="#c08a4d" />
          <path d="M157 206Q150 226 164 247L170 235L161 203Z" fill="#ecc391" />
          <path d="M499 199Q514 213 511 235Q505 256 488 265L480 200Z" fill="#c08a4d" />
          <path d="M500 206Q506 226 493 247L487 235L496 203Z" fill="#ecc391" />
          <path d="M478 235L502 250L504 290L465 320Z" fill="#c08a4d" />
          <path d="M176 150Q186 104 250 102H405Q468 106 478 150L492 238Q495 282 470 312Q450 340 400 340H245Q207 328 189 305Q164 280 164 238Z" fill="#c08a4d" />
          <path d="M180 170Q176 278 203 303Q218 320 246 330H410Q456 322 472 295Q486 270 480 170Q468 105 400 104H250Q190 108 180 170Z" fill="url(#rh-M)" />
          <path d="M192 170Q190 138 215 120Q240 104 330 114Q400 102 440 118Q470 138 471 170V238Q470 295 410 295H252Q190 294 191 236Z" fill="url(#rh-F)" />
          <circle cx="237" cy="213" r="33" fill="#fdeedd" opacity=".15" />
          <path d="M211 186Q237 168 263 186" fill="none" stroke="#e6b684" strokeWidth="5" opacity=".6" />
          <g className="rh-eye" style={{ transformOrigin: '237px 210px' }}>
            <circle cx="237" cy="210" r="28" fill="#04060b" />
            <circle cx="231" cy="199" r="16" fill="url(#rh-E)" />
            <circle cx="228" cy="225" r="10" fill="url(#rh-E)" opacity=".55" />
            <path d="M213 212Q237 206 259 217" fill="none" stroke="#04060b" strokeWidth="6" />
          </g>
          <circle cx="420" cy="213" r="33" fill="#fdeedd" opacity=".15" />
          <path d="M394 186Q420 168 446 186" fill="none" stroke="#e6b684" strokeWidth="5" opacity=".6" />
          <g className="rh-eye" style={{ transformOrigin: '420px 210px' }}>
            <circle cx="420" cy="210" r="28" fill="#04060b" />
            <circle cx="414" cy="199" r="16" fill="url(#rh-E)" />
            <circle cx="411" cy="225" r="10" fill="url(#rh-E)" opacity=".55" />
            <path d="M396 212Q420 206 442 217" fill="none" stroke="#04060b" strokeWidth="6" />
          </g>
          <g className="rh-brow">
            <path d="M197 169Q198 163 206 162Q225 156 245 162Q258 166 270 165Q277 167 276 173Q273 179 262 177Q240 173 230 170Q215 168 206 173Q197 175 197 169Z" fill="#4e2d14" />
            <g transform="translate(657 0) scale(-1 1)">
              <path d="M197 169Q198 163 206 162Q225 156 245 162Q258 166 270 165Q277 167 276 173Q273 179 262 177Q240 173 230 170Q215 168 206 173Q197 175 197 169Z" fill="#4e2d14" />
            </g>
          </g>
          <path d="M330 226Q338 240 341 254H319Q322 240 330 226Z" fill="#f1c594" opacity=".7" />
          <path d="M321 257H340" fill="none" stroke="#dda473" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
          <g className="rh-mouth">
            <path d="M296 274Q308 268 322 268" fill="none" stroke="#6e4726" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M336 268Q350 268 364 275" fill="none" stroke="#6e4726" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M295 287Q295 281 301 281Q305 283 306 289Q309 293 318 292Q324 291 325 283Q330 275 335 283Q336 291 342 292Q352 293 354 289Q355 281 361 281Q367 283 364 297Q362 304 354 304H305Q297 304 295 287Z" fill="#5a3520" />
          </g>
          <path d="M168 235Q159 225 160 200Q150 160 153 112Q163 76 192 65Q196 42 230 35Q250 32 266 35Q285 15 320 21Q345 24 357 33Q374 20 389 42Q405 35 431 38L437 52Q500 68 505 115Q510 150 499 205Q498 232 490 240Q482 236 481 202Q475 160 466 140Q455 112 415 111Q400 107 385 108Q360 116 335 117Q300 114 270 107Q230 105 210 122Q185 138 180 180Q176 205 174 225Q172 234 168 235Z" fill="url(#rh-H)" stroke="#2a180f" strokeWidth="5" strokeLinejoin="round" />
          <path d="M171 135Q168 92 204 75Q203 52 240 47H274Q290 28 320 34Q345 40 359 49Q372 32 381 51Q405 46 424 50" fill="none" stroke="#5d3b2d" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M466 78Q492 95 492 150" fill="none" stroke="#573628" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M190 150Q195 118 250 100Q300 104 335 111Q380 98 430 103Q460 112 470 140" fill="none" stroke="#26150c" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" opacity=".6" />
          <path d="M240 79Q265 73 292 76L280 64Q297 68 316 77L300 55Q330 75 364 90Q340 86 327 80L343 91Q320 88 305 84L309 92Q280 80 240 81Z" fill="#7a5f52" />
          <path d="M324 45Q345 55 367 72L360 57L371 72L385 55Q390 65 389 82L384 70L371 85Q350 70 324 45Z" fill="#7a5f52" />
          <path d="M410 91Q420 75 436 70L428 79Q440 77 450 80Q428 82 410 91Z" fill="#7a5f52" />
          <path d="M434 91Q450 88 467 98Q450 97 434 91Z" fill="#7a5f52" />
        </g>
        <g className="rh-armL">
          <path d="M262 395Q235 407 205 411Q184 407 165 390Q146 368 130 344Q124 331 135 313Q148 299 162 305Q170 311 170 317Q178 310 188 321Q192 331 189 341Q203 344 214 357L240 335L275 360Z" fill="#c08a4d" />
          <path d="M262 385Q232 400 208 401Q190 397 172 380Q156 361 148 346Q160 337 171 343Q198 345 211 362L245 345Z" fill="url(#rh-A)" />
          <ellipse cx="188" cy="362" rx="22" ry="9" transform="rotate(42 188 362)" fill="#fbe3c6" />
          <path d="M144 333L155 319" fill="none" stroke="#fbe3c6" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M172 339Q177 334 177 327" fill="none" stroke="#eebd8c" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M203 349Q209 359 208 371" fill="none" stroke="#c08a4d" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        </g>
        <g className="rh-armR">
          <path d="M395 379Q450 380 478 370Q500 350 519 317Q523 303 536 291Q542 275 529 262Q513 249 499 254Q489 258 491 272Q488 288 474 302Q458 318 452 330L395 335Z" fill="#c08a4d" />
          <path d="M400 366Q450 369 474 358Q490 342 508 309L517 297Q504 301 490 299Q468 312 457 330Q440 345 400 345Z" fill="url(#rh-A)" />
          <ellipse cx="479" cy="325" rx="22" ry="11" transform="rotate(-48 479 325)" fill="#fbe3c6" />
          <ellipse cx="444" cy="347" rx="16" ry="7" transform="rotate(-8 444 347)" fill="#fbe3c6" />
          <path d="M507 269L522 282" fill="none" stroke="#fbe3c6" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M489 286Q496 297 506 297" fill="none" stroke="#c08a4d" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M461 322Q458 330 461 334" fill="none" stroke="#c08a4d" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M413 345V374" fill="none" stroke="#c08a4d" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
        </g>
        <g className="rh-scarf">
          <path d="M211 334Q225 319 260 317Q285 317 296 320Q380 308 432 310Q456 311 458 318Q457 328 440 337Q390 362 345 378Q310 395 280 404Q260 408 246 396Q226 372 211 340Z" fill="url(#rh-C)" stroke="#0b0a0b" strokeWidth="7" strokeLinejoin="round" />
          <path d="M217 341Q226 360 248 382" fill="none" stroke="#636161" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M287 325Q240 345 253 400" fill="none" stroke="#0b0a0b" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M292 330Q263 345 262 378" fill="none" stroke="#565455" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M269 396Q272 378 309 356" fill="none" stroke="#0b0a0b" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      </g>
    </>
  );
});
